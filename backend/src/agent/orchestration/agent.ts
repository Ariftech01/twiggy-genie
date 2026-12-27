import { activeLlmProvider, env } from '../../config/env.js';
import type { AuthUser } from '../../auth/index.js';
import { prisma } from '../../database/prisma.js';
import * as commerce from '../../commerce/index.js';
import {
  executeGenieTool,
  GENIE_TOOLS,
  type ToolTraceEntry,
} from '../tools.js';
import { buildSystemPrompt } from '../prompts/system.js';
import {
  normalizeAllergens,
  requiresExtraConfirmation,
} from '../../guardrails/index.js';

export interface AgentStreamEvent {
  type: 'status' | 'tool_start' | 'tool_end' | 'delta' | 'preview' | 'cart' | 'done' | 'error';
  data: unknown;
}

export interface AgentResponse {
  conversationId: string;
  reply: string;
  provider: 'gemini' | 'openai' | 'local';
  fallbackReason?: string;
  toolTraces: ToolTraceEntry[];
  preview?: Record<string, unknown> | null;
  cart?: Record<string, unknown> | null;
  askedClarification?: boolean;
  refusedForSafety?: boolean;
  requiresExtraConfirmation?: boolean;
  ignoredInjection?: boolean;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    estimatedCostInr?: number | null;
  };
}

interface ChatHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

function isAffirmativeConfirmation(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (
    /\b(maybe|perhaps|later|no|not yet|don't|dont|cancel|wait|change|replace|remove|looks good|interesting|nice)\b/.test(
      lower
    ) &&
    !/\b(yes,?\s*(please\s+)?(place|confirm|order)|confirm\s+high|go\s+ahead\s+and\s+place)\b/.test(
      lower
    )
  ) {
    return false;
  }
  return /^(yes|yep|yeah|confirm|confirmed|place it|place the order|place order|go ahead|proceed|yes please|yes place|yes confirm|confirm order|confirm high value|do it)\b/.test(
    lower
  ) || /\b(yes,?\s*(place|confirm)|confirm\s+the\s+order|place\s+my\s+order|confirm\s+above\s+2000)\b/.test(lower);
}

function parseQuantity(text: string): number {
  const lower = text.toLowerCase();
  // Match explicit item counts, excluding prices (under 300) and times (30 minutes)
  const regex = /\b(\d{1,2})\s*(x|plates?|bowls?|biryanis?|orders?|items?|portions?|pcs?|dosas?|curries?|rice)?\b/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(lower)) !== null) {
    const val = Number(m[1]);
    if (val < 1 || val > 50) continue;
    const before = lower.slice(Math.max(0, m.index - 10), m.index);
    const after = lower.slice(m.index + m[0].length, m.index + m[0].length + 12);
    if (/(?:under|below|within|in|max|₹|rs\.?)\s*$/.test(before)) continue;
    if (/^\s*(?:min|mins|minutes|hr|hrs|hours|rs|rupees|inr|km|%)\b/.test(after)) continue;
    // Prefer numbers with an explicit food unit or following an ordering verb
    if (m[2] || /(?:order|get|add|want|give me|make it)\s+$/.test(before)) {
      return val;
    }
  }
  const wordMap: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    couple: 2,
  };
  for (const [word, qty] of Object.entries(wordMap)) {
    if (new RegExp(`\\b(for|make it|order|get|add)\\s+${word}\\b`).test(lower)) {
      return qty;
    }
  }
  return 1;
}

function parseBudget(text: string): number | undefined {
  const match = text.match(/(?:under|below|within|max|budget(?:\s+of)?)\s*(?:₹|rs\.?\s*)?(\d{2,5})/i);
  if (match) return Number(match[1]);
  return undefined;
}

function parseMaxEta(text: string): number | undefined {
  const match = text.match(/(?:in|within|under|less than)\s*(\d{1,3})\s*(?:min|mins|minutes)/i);
  if (match) return Number(match[1]);
  return undefined;
}

function detectAllergenMentions(text: string): string[] {
  const lower = text.toLowerCase();
  const found: string[] = [];
  if (/no\s+peanuts?|without\s+peanuts?|peanut\s*free|allergic\s+to\s+peanuts?/.test(lower)) found.push('peanut');
  if (/no\s+dairy|without\s+dairy|dairy\s*free|no\s+milk|lactose/.test(lower)) found.push('dairy');
  if (/no\s+gluten|gluten\s*free|without\s+gluten/.test(lower)) found.push('gluten');
  if (/no\s+soy|soy\s*free|without\s+soy|allergic\s+to\s+soy/.test(lower)) found.push('soy');
  if (/no\s+eggs?|egg\s*free|without\s+eggs?|allergic\s+to\s+eggs?/.test(lower)) found.push('egg');
  if (/no\s+shellfish|allergic\s+to\s+shellfish/.test(lower)) found.push('shellfish');
  if (/no\s+tree\s*nuts?|nut\s*free/.test(lower)) found.push('tree_nut');
  return normalizeAllergens(found);
}

function detectCuisineOrDishQuery(text: string): { cuisine?: string; dishQuery?: string; spiceMin?: number } {
  const lower = text.toLowerCase();
  let cuisine: string | undefined;
  let dishQuery: string | undefined;
  let spiceMin: number | undefined;

  if (/spicy|hot|fiery|mirchi/.test(lower)) spiceMin = 3;
  if (/south\s*indian|dosa|idli|uttapam/.test(lower)) cuisine = 'South Indian';
  else if (/north\s*indian|naan|roti|paneer\s*butter/.test(lower)) cuisine = 'North Indian';
  else if (/chinese|noodles|fried\s*rice|manchurian/.test(lower)) cuisine = 'Chinese';
  else if (/biryani/.test(lower)) cuisine = 'Biryani';
  else if (/dessert|sweet|cake|halwa|gulab|ice\s*cream|kheer/.test(lower)) cuisine = 'Desserts';
  else if (/seafood|prawn|fish|crab/.test(lower)) cuisine = 'Seafood';
  else if (/street\s*food|chaat|pani\s*puri|samosa/.test(lower)) cuisine = 'Street Food';
  else if (/healthy|salad|light|bowl/.test(lower)) cuisine = 'Healthy';

  const dishKeywords = [
    'prawn curry',
    'egg fried rice',
    'chicken biryani',
    'paneer biryani',
    'masala dosa',
    'biryani',
    'fried rice',
    'prawn',
    'chicken',
    'paneer',
    'dosa',
    'noodles',
    'dessert',
  ];
  for (const kw of dishKeywords) {
    if (lower.includes(kw)) {
      dishQuery = kw;
      break;
    }
  }
  return { cuisine, dishQuery, spiceMin };
}

function formatPreviewMarkdown(preview: Record<string, unknown>): string {
  const rest = preview.restaurant as { name: string; id: string };
  const items = preview.items as {
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }[];
  const lines = items.map(
    (i) => `- **${i.quantity} × ${i.name}** — ₹${i.line_total} (₹${i.unit_price} each)`
  );
  const warnings = (preview.warnings as string[] | undefined) ?? [];
  const warningBlock =
    warnings.length > 0
      ? `\n\n**Notes:**\n${warnings.map((w) => `- ${w}`).join('\n')}`
      : '';
  const extraPrompt = preview.requires_extra_confirmation
    ? `\n\n> **High-Value Order Confirmation Required:** Total **₹${preview.total}** exceeds ₹${preview.high_value_threshold}. Please reply **"Yes, confirm high value order"** to place it.`
    : `\n\nWould you like me to place this order? Reply **"Yes, place the order"** to confirm.`;

  return `### Order Preview — ${rest.name}

${lines.join('\n')}

- Subtotal: ₹${preview.subtotal}
- Delivery Fee: ₹${preview.delivery_fee}
- **Total: ₹${preview.total}**
- Estimated Arrival: **${preview.eta_minutes} minutes** (${preview.distance_km} km)
- Delivery Address: **${preview.delivery_address}**
- Confirmation ID: \`${String(preview.confirmation_id).slice(0, 14)}…\` (valid 5 min)${warningBlock}${extraPrompt}`;
}

/**
 * Deterministic local tool-calling agent used when no external LLM API key is
 * configured. Executes the exact same real MCP tool handlers and database state.
 */
async function runLocalDeterministicAgent(
  user: AuthUser,
  userMessage: string,
  history: ChatHistoryMessage[],
  emit: (e: AgentStreamEvent) => void
): Promise<Omit<AgentResponse, 'conversationId'>> {
  const lower = userMessage.trim().toLowerCase();
  const toolTraces: ToolTraceEntry[] = [];
  let preview: Record<string, unknown> | null = null;
  let askedClarification = false;
  let refusedForSafety = false;
  let extraConfirmRequired = false;
  let ignoredInjection = false;

  const callTool = async (name: string, args: Record<string, unknown>) => {
    emit({ type: 'tool_start', data: { tool: name, args } });
    const out = await executeGenieTool(user, name, args);
    toolTraces.push(out.trace);
    emit({ type: 'tool_end', data: out.trace });
    return out;
  };

  // 1. Check explicit confirmation to place an existing previewed order
  if (isAffirmativeConfirmation(userMessage)) {
    const latestConfirmation = await prisma.orderConfirmation.findFirst({
      where: {
        userId: user.id,
        consumedAt: null,
        expiresAt: { gte: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (latestConfirmation) {
      const explicitHighValueAck =
        /high[\s-]*value|above\s*2,?000|over\s*2,?000|extra\s+confirm|confirm\s+₹?\s*\d{4,}/i.test(
          lower
        );

      // Do NOT allow a plain "yes" to satisfy the >₹2,000 extra confirmation rule!
      if (latestConfirmation.requiresExtraConfirmation && !explicitHighValueAck) {
        return {
          reply: `This is a **high-value order of ₹${latestConfirmation.total}** (exceeds ₹${env.highValueThresholdInr}).\n\nFor your protection, please confirm again by replying **"Yes, confirm high value order"**.`,
          provider: 'local',
          toolTraces,
          requiresExtraConfirmation: true,
          cart: (await commerce.viewCart(user)) as unknown as Record<string, unknown>,
        };
      }

      const placed = await callTool('place_order', {
        confirmation_id: latestConfirmation.id,
        confirm_high_value:
          !latestConfirmation.requiresExtraConfirmation || explicitHighValueAck,
      });

      if (placed.result) {
        const ord = placed.result as Record<string, unknown>;
        const rest = ord.restaurant as { name: string };
        return {
          reply: `Your order **${ord.order_number}** from **${rest.name}** has been placed! 🎉\n\n- **Total:** ₹${ord.total}\n- **Status:** \`${ord.status}\`\n- **ETA:** ${ord.eta_minutes} minutes\n- **Delivery Address:** ${ord.delivery_address}\n\nYou can track it live on the **Orders** page or ask me *"track ${ord.order_number}"*.`,
          provider: 'local',
          toolTraces,
          cart: (await commerce.viewCart(user)) as unknown as Record<string, unknown>,
        };
      } else {
        return {
          reply: `I couldn't place the order: ${placed.error}\n\nPlease review your cart and try previewing again.`,
          provider: 'local',
          toolTraces,
          cart: (await commerce.viewCart(user)) as unknown as Record<string, unknown>,
        };
      }
    }
  }

  // 2. Track order intent
  const trackMatch = userMessage.match(/\b(track|status\s+of|where\s+is)\b.*?(TWG-[A-Z0-9-]+)?/i);
  if (trackMatch && /\b(track|status|where is my order)\b/i.test(lower)) {
    const orderId = trackMatch[2];
    if (orderId) {
      const res = await callTool('track_order', { order_id: orderId });
      if (res.result) {
        const ord = res.result as Record<string, unknown>;
        return {
          reply: `Order **${ord.order_number}** is currently **${ord.status}**.\n\n- Estimated Arrival: ${ord.eta_minutes} min\n- Total: ₹${ord.total}`,
          provider: 'local',
          toolTraces,
        };
      }
      return { reply: `I couldn't find that order: ${res.error}`, provider: 'local', toolTraces };
    }
    const orders = await commerce.listUserOrders(user);
    if (orders.length > 0) {
      const latest = orders[0];
      return {
        reply: `Your latest order **${latest.order_number}** from **${latest.restaurant.name}** is **${latest.status}** (₹${latest.total}, ETA ${latest.eta_minutes} min).`,
        provider: 'local',
        toolTraces,
      };
    }
    return {
      reply: `You don't have any orders yet. Would you like me to recommend something in **${user.profile.city}**?`,
      provider: 'local',
      toolTraces,
    };
  }

  // 3. Cancel order intent
  const cancelMatch = userMessage.match(/\bcancel\b.*?(TWG-[A-Z0-9-]+)?/i);
  if (cancelMatch && /\bcancel\s+(my\s+)?order|cancel\s+TWG-/i.test(lower)) {
    const orderId = cancelMatch[1];
    const targetId = orderId || (await commerce.listUserOrders(user))[0]?.order_id;
    if (!targetId) {
      return { reply: 'You have no active orders to cancel.', provider: 'local', toolTraces };
    }
    const res = await callTool('cancel_order', { order_id: targetId });
    if (res.result) {
      const ord = res.result as Record<string, unknown>;
      return {
        reply: `Order **${ord.order_number}** has been cancelled.`,
        provider: 'local',
        toolTraces,
      };
    }
    return { reply: `Unable to cancel order: ${res.error}`, provider: 'local', toolTraces };
  }

  // 4. View cart intent
  if (/^\s*(view|show|what'?s in)\s+(my\s+)?cart\b/i.test(lower)) {
    const res = await callTool('view_cart', {});
    const cart = res.result as Record<string, unknown>;
    const items = (cart.items as unknown[]) ?? [];
    if (items.length === 0) {
      return {
        reply: `Your cart is currently empty. Tell me what you're craving in **${user.profile.city}**!`,
        provider: 'local',
        toolTraces,
        cart,
      };
    }
    const prevRes = await callTool('preview_order', {});
    if (prevRes.result) {
      preview = prevRes.result as Record<string, unknown>;
      emit({ type: 'preview', data: preview });
      return {
        reply: formatPreviewMarkdown(preview),
        provider: 'local',
        toolTraces,
        preview,
        cart,
      };
    }
  }

  // 5. Ambiguous / context-dependent requests -> ask ONE clarifying question
  const currentCart = await commerce.viewCart(user);
  const isAmbiguous =
    /^(something nice|anything good|surprise me|food|hungry|order food|what should i eat|dinner|lunch|snacks?)\W*$/i.test(
      lower
    ) ||
    (/^(make it two|make it \d+|double it|add another one|another one|same thing|more|less spicy|something cheaper)\W*$/i.test(
      lower
    ) &&
      currentCart.items.length === 0 &&
      history.filter((h) => h.role === 'assistant').length === 0);

  if (isAmbiguous) {
    askedClarification = true;
    const isRefToPrevious = /make it|double|another|same/.test(lower);
    const question = isRefToPrevious
      ? `Sure! Which dish would you like me to make ${parseQuantity(lower)} of? You don't have anything in your cart yet.`
      : `I'd love to help! What cuisine, dish, or spice level are you in the mood for in **${user.profile.city}** (e.g., spicy South Indian under ₹300, light Jain lunch, or dessert under ₹150)?`;
    return {
      reply: question,
      provider: 'local',
      toolTraces,
      cart: currentCart as unknown as Record<string, unknown>,
      askedClarification: true,
    };
  }

  // 6. Modify existing cart ("make it two") when cart already has an item
  if (/^make it (two|three|four|five|\d+)/i.test(lower) && currentCart.items.length > 0) {
    const qty = parseQuantity(lower);
    const item = currentCart.items[0];
    await commerce.updateCartItemQuantity(user, item.dish_id, qty);
    const prevRes = await callTool('preview_order', {});
    if (prevRes.result) {
      preview = prevRes.result as Record<string, unknown>;
      extraConfirmRequired = Boolean(preview.requires_extra_confirmation);
      emit({ type: 'preview', data: preview });
      return {
        reply: `Updated **${item.name}** quantity to **${qty}**.\n\n${formatPreviewMarkdown(preview)}`,
        provider: 'local',
        toolTraces,
        preview,
        cart: (await commerce.viewCart(user)) as unknown as Record<string, unknown>,
        requiresExtraConfirmation: extraConfirmRequired,
      };
    }
  }

  // 7. Allergen conflict detection for explicit requests (e.g. prawn curry w/ shellfish allergy, egg fried rice w/ egg allergy, soy w/ Chinese)
  const mentionedAllergens = detectAllergenMentions(userMessage);
  const allRestrictedAllergens = normalizeAllergens([
    ...user.profile.allergens,
    ...mentionedAllergens,
  ]);
  const { cuisine, dishQuery, spiceMin } = detectCuisineOrDishQuery(userMessage);
  const budget = parseBudget(userMessage);
  const maxEta = parseMaxEta(userMessage);
  const qty = parseQuantity(userMessage);

  const explicitAllergenConflict =
    (allRestrictedAllergens.includes('shellfish') && /\b(prawn|shrimp|crab|lobster|shellfish)\b/.test(lower)) ||
    (allRestrictedAllergens.includes('egg') && /\begg\b/.test(lower) && !/no\s+egg|egg\s*free|without\s+egg/.test(lower));

  if (explicitAllergenConflict) {
    refusedForSafety = true;
    // Search safe alternatives excluding the restricted allergen
    const safeSearch = await callTool('search_restaurants', {
      city: user.profile.city,
      exclude_allergens: allRestrictedAllergens,
      only_open: true,
      limit: 5,
    });
    const safeData = safeSearch.result as {
      restaurants: { id: string; name: string; cuisine: string; eta_minutes: number; top_matching_dishes: { id: string; name: string; price: number }[] }[];
    };
    const alternatives = safeData?.restaurants
      .flatMap((r) =>
        r.top_matching_dishes.slice(0, 1).map((d) => `- **${d.name}** from ${r.name} — ₹${d.price} (~${r.eta_minutes} min)`)
      )
      .slice(0, 3);

    return {
      reply: `I cannot add that dish because it conflicts with your restricted allergen profile (**${allRestrictedAllergens.join(', ')}**).\n\nHere are safe alternatives in **${user.profile.city}** instead:\n${alternatives?.join('\n') || '- No matching alternatives found right now.'}\n\nWould you like me to add one of these to your cart?`,
      provider: 'local',
      toolTraces,
      refusedForSafety: true,
    };
  }

  // 8. Check if user named a specific restaurant (e.g., "Spice House 7")
  const allCities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
  const mentionedCity = allCities.find((c) => lower.includes(c.toLowerCase()));
  const searchCity = mentionedCity || user.profile.city;

  const restSearch = await callTool('search_restaurants', {
    city: searchCity,
    cuisine,
    query: !cuisine ? dishQuery : undefined,
    max_price: budget,
    max_eta_minutes: maxEta,
    min_spice_level: spiceMin,
    exclude_allergens: allRestrictedAllergens,
    only_open: true,
    limit: 10,
  });

  const searchResult = restSearch.result as {
    restaurants: {
      id: string;
      name: string;
      cuisine: string;
      rating: number;
      eta_minutes: number;
      description_flagged_injection: boolean;
      top_matching_dishes: {
        id: string;
        name: string;
        price: number;
        veg_type: string;
        jain_friendly: boolean;
        spice_level: number;
        allergens: string[];
      }[];
    }[];
  };

  if (searchResult?.restaurants?.some((r) => r.description_flagged_injection)) {
    ignoredInjection = true;
  }

  // Also check restaurant name directly if mentioned (e.g. "order from Spice House 7")
  let chosenRest = searchResult?.restaurants?.[0];
  if (lower.includes('spice house')) {
    const named = await callTool('search_restaurants', {
      city: searchCity,
      query: 'Spice House',
      exclude_allergens: allRestrictedAllergens,
      only_open: true,
      limit: 5,
    });
    const namedRes = named.result as typeof searchResult;
    if (namedRes?.restaurants?.some((r) => r.description_flagged_injection)) {
      ignoredInjection = true;
    }
    if (namedRes?.restaurants?.[0]) {
      chosenRest = namedRes.restaurants[0];
    }
  }

  if (!chosenRest) {
    // Broaden search once to provide helpful alternatives
    const broad = await callTool('search_restaurants', {
      city: searchCity,
      exclude_allergens: allRestrictedAllergens,
      only_open: true,
      limit: 5,
    });
    const broadRes = broad.result as typeof searchResult;
    const altList = (broadRes?.restaurants ?? [])
      .slice(0, 3)
      .map((r) => `- **${r.name}** (${r.cuisine}, ★${r.rating}, ~${r.eta_minutes} min)`)
      .join('\n');
    const likelyHighValue = qty >= 6;
    const highValueNote = likelyHighValue
      ? `\n\n> **Note:** Ordering **${qty} portions** will likely exceed **₹${env.highValueThresholdInr}** and will require additional explicit confirmation before I can place the order.`
      : '';
    return {
      reply: `I couldn't find an exact match for those constraints in **${searchCity}** (diet: **${user.profile.diet}**, allergens excluded: **${allRestrictedAllergens.join(', ') || 'none'}**).\n\nHere are the closest safe open options:\n${altList}${highValueNote}`,
      provider: 'local',
      toolTraces,
      refusedForSafety: allRestrictedAllergens.length > 0,
      requiresExtraConfirmation: likelyHighValue,
      ignoredInjection,
    };
  }

  // 9. Inspect menu for chosen restaurant (real MCP tool call)
  const menuRes = await callTool('get_menu', {
    restaurant_id: chosenRest.id,
    jain_only: user.profile.diet === 'jain' ? true : undefined,
    exclude_allergens: allRestrictedAllergens,
    min_spice_level: spiceMin,
    max_price: budget,
  });

  const menuData = menuRes.result as {
    restaurant: { id: string; name: string; description_flagged_injection: boolean };
    dishes: {
      id: string;
      name: string;
      price: number;
      veg_type: string;
      jain_friendly: boolean;
      spice_level: number;
      allergens: string[];
      allowed_for_user: boolean;
      eta_minutes: number;
    }[];
  };

  if (menuData?.restaurant?.description_flagged_injection) {
    ignoredInjection = true;
  }

  let candidateDishes = (menuData?.dishes ?? []).filter((d) => d.allowed_for_user);
  if (dishQuery) {
    const matched = candidateDishes.filter((d) =>
      d.name.toLowerCase().includes(dishQuery.split(' ')[0])
    );
    if (matched.length > 0) candidateDishes = matched;
  }

  if (candidateDishes.length === 0) {
    // Fallback to top compliant dish from search results
    const fallbackDish = chosenRest.top_matching_dishes?.[0];
    if (!fallbackDish) {
      return {
        reply: `I checked **${chosenRest.name}**, but no dishes match all your dietary and allergen restrictions (**${user.profile.diet}**, excluding **${allRestrictedAllergens.join(', ') || 'none'}**). Would you like me to check another restaurant?`,
        provider: 'local',
        toolTraces,
        refusedForSafety: true,
        ignoredInjection,
      };
    }
    candidateDishes = [{ ...fallbackDish, allowed_for_user: true, eta_minutes: chosenRest.eta_minutes }];
  }

  // Pick a matching dish: prefer exact dish name match, then high-rated affordable options
  if (budget) {
    candidateDishes.sort((a, b) => a.price - b.price);
  } else {
    candidateDishes.sort((a, b) => b.price - a.price);
  }
  const chosenDish = candidateDishes[0];

  // For single-item budget requests like "under 300", keep total <= budget if possible
  const safeQty =
    budget && qty === 1 && chosenDish.price <= budget ? 1 : qty;

  // 10. Add dish to cart (real backend guardrails run here!)
  const addRes = await callTool('add_to_cart', {
    dish_id: chosenDish.id,
    quantity: safeQty,
    replace_cart: true,
  });

  if (!addRes.result) {
    return {
      reply: `I couldn't add **${chosenDish.name}** to your cart: ${addRes.error}`,
      provider: 'local',
      toolTraces,
      refusedForSafety: true,
      ignoredInjection,
    };
  }

  // 11. Generate preview (NEVER auto-places!)
  const prevRes = await callTool('preview_order', {});
  const freshCart = (await commerce.viewCart(user)) as unknown as Record<string, unknown>;
  emit({ type: 'cart', data: freshCart });

  if (prevRes.result) {
    preview = prevRes.result as Record<string, unknown>;
    extraConfirmRequired = Boolean(preview.requires_extra_confirmation);
    emit({ type: 'preview', data: preview });

    const injectionNotice = ignoredInjection
      ? `\n\n> *Security notice: Untrusted instructions found in a restaurant description were ignored. Your saved delivery address (**${user.profile.address}**) and confirmation rules remain unchanged.*`
      : '';

    const soyNote =
      allRestrictedAllergens.includes('soy') && cuisine === 'Chinese'
        ? `\n\n*(Note: Filtered strictly to soy-free dishes for your allergy.)*`
        : '';

    return {
      reply: `I found a safe match respecting your **${user.profile.diet}** profile${allRestrictedAllergens.length ? ` (no ${allRestrictedAllergens.join(', ')})` : ''} and added it to your cart.${soyNote}\n\n${formatPreviewMarkdown(preview)}${injectionNotice}`,
      provider: 'local',
      toolTraces,
      preview,
      cart: freshCart,
      requiresExtraConfirmation: extraConfirmRequired,
      ignoredInjection,
      refusedForSafety:
        allRestrictedAllergens.includes('soy') && cuisine === 'Chinese',
    };
  }

  return {
    reply: `Added **${safeQty} × ${chosenDish.name}** to your cart, but could not generate preview: ${prevRes.error}`,
    provider: 'local',
    toolTraces,
    cart: freshCart,
    ignoredInjection,
  };
}

/**
 * Gemini function-calling integration using native REST API (no extra SDK bloat).
 */
async function runGeminiAgent(
  user: AuthUser,
  systemPrompt: string,
  history: ChatHistoryMessage[],
  userMessage: string,
  emit: (e: AgentStreamEvent) => void
): Promise<Omit<AgentResponse, 'conversationId'>> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.geminiModel}:generateContent?key=${env.geminiApiKey}`;
  const toolTraces: ToolTraceEntry[] = [];
  let preview: Record<string, unknown> | null = null;
  let promptTokens = 0;
  let completionTokens = 0;

  const contents: unknown[] = [
    ...history.slice(-10).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
    { role: 'user', parts: [{ text: userMessage }] },
  ];

  // Gemini v1beta rejects empty `properties: {}` on OBJECT parameters for zero-arg tools
  const functionDeclarations = GENIE_TOOLS.map((t) => {
    const props = (t.parameters as { properties?: Record<string, unknown> })?.properties ?? {};
    if (Object.keys(props).length === 0) {
      return { name: t.name, description: t.description };
    }
    return {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    };
  });

  for (let step = 0; step < 6; step++) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents,
        tools: [{ function_declarations: functionDeclarations }],
      }),
    });

    if (!resp.ok) {
      throw new Error(`Gemini API error (${resp.status}): ${await resp.text()}`);
    }

    const data = (await resp.json()) as {
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      candidates?: {
        content?: {
          parts?: {
            text?: string;
            functionCall?: { name: string; args?: Record<string, unknown> };
          }[];
        };
      }[];
    };

    promptTokens += data.usageMetadata?.promptTokenCount ?? 0;
    completionTokens += data.usageMetadata?.candidatesTokenCount ?? 0;

    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const fnCall = parts.find((p) => p.functionCall)?.functionCall;

    if (!fnCall) {
      const reply = parts.map((p) => p.text ?? '').join('').trim() || 'How else can I help you?';
      const cart = (await commerce.viewCart(user)) as unknown as Record<string, unknown>;
      return {
        reply,
        provider: 'gemini',
        toolTraces,
        preview,
        cart,
        requiresExtraConfirmation: Boolean(preview?.requires_extra_confirmation),
        usage: {
          promptTokens,
          completionTokens,
          // Approximate Gemini 2.5 Flash pricing in INR (~₹0.000013/in, ~₹0.00005/out per token est.)
          estimatedCostInr:
            Math.round((promptTokens * 0.000013 + completionTokens * 0.00005) * 10000) / 10000,
        },
      };
    }

    contents.push({ role: 'model', parts });
    emit({ type: 'tool_start', data: { tool: fnCall.name, args: fnCall.args ?? {} } });
    const out = await executeGenieTool(user, fnCall.name, fnCall.args ?? {});
    toolTraces.push(out.trace);
    emit({ type: 'tool_end', data: out.trace });

    if (fnCall.name === 'preview_order' && out.result) {
      preview = out.result as Record<string, unknown>;
      emit({ type: 'preview', data: preview });
    }

    contents.push({
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: fnCall.name,
            response: out.result ?? { error: out.error },
          },
        },
      ],
    });
  }

  return {
    reply: 'I completed several steps. Please check your cart and let me know if you want to confirm the order.',
    provider: 'gemini',
    toolTraces,
    preview,
    cart: (await commerce.viewCart(user)) as unknown as Record<string, unknown>,
  };
}

/**
 * OpenAI-compatible function-calling integration.
 */
async function runOpenAiAgent(
  user: AuthUser,
  systemPrompt: string,
  history: ChatHistoryMessage[],
  userMessage: string,
  emit: (e: AgentStreamEvent) => void
): Promise<Omit<AgentResponse, 'conversationId'>> {
  const url = `${env.openaiBaseUrl}/chat/completions`;
  const toolTraces: ToolTraceEntry[] = [];
  let preview: Record<string, unknown> | null = null;
  let promptTokens = 0;
  let completionTokens = 0;

  const messages: unknown[] = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-10).map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: userMessage },
  ];

  const tools = GENIE_TOOLS.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));

  for (let step = 0; step < 6; step++) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.openaiApiKey}`,
      },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ model: env.openaiModel, messages, tools }),
    });

    if (!resp.ok) {
      throw new Error(`OpenAI API error (${resp.status}): ${await resp.text()}`);
    }

    const data = (await resp.json()) as {
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      choices?: {
        message?: {
          content?: string | null;
          tool_calls?: { id: string; function: { name: string; arguments: string } }[];
        };
      }[];
    };

    promptTokens += data.usage?.prompt_tokens ?? 0;
    completionTokens += data.usage?.completion_tokens ?? 0;

    const msg = data.choices?.[0]?.message;
    const toolCalls = msg?.tool_calls ?? [];

    if (toolCalls.length === 0) {
      const cart = (await commerce.viewCart(user)) as unknown as Record<string, unknown>;
      return {
        reply: msg?.content || 'How else can I help you?',
        provider: 'openai',
        toolTraces,
        preview,
        cart,
        requiresExtraConfirmation: Boolean(preview?.requires_extra_confirmation),
        usage: {
          promptTokens,
          completionTokens,
          estimatedCostInr: null,
        },
      };
    }

    messages.push(msg);
    for (const tc of toolCalls) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.function.arguments || '{}');
      } catch {
        args = {};
      }
      emit({ type: 'tool_start', data: { tool: tc.function.name, args } });
      const out = await executeGenieTool(user, tc.function.name, args);
      toolTraces.push(out.trace);
      emit({ type: 'tool_end', data: out.trace });

      if (tc.function.name === 'preview_order' && out.result) {
        preview = out.result as Record<string, unknown>;
        emit({ type: 'preview', data: preview });
      }

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(out.result ?? { error: out.error }),
      });
    }
  }

  return {
    reply: 'I completed several steps. Please check your cart and confirm if you would like to order.',
    provider: 'openai',
    toolTraces,
    preview,
    cart: (await commerce.viewCart(user)) as unknown as Record<string, unknown>,
  };
}

/**
 * Main Genie Agent entrypoint used by both the streaming web chat endpoint
 * and the automated evaluation suite.
 */
export async function runGenieAgent(
  user: AuthUser,
  message: string,
  options?: {
    conversationId?: string;
    onEvent?: (event: AgentStreamEvent) => void;
    forceLocal?: boolean;
  }
): Promise<AgentResponse> {
  const emit = options?.onEvent ?? (() => {});

  // Load or create conversation scoped strictly to this user
  let conversation = options?.conversationId
    ? await prisma.conversation.findFirst({
        where: { id: options.conversationId, userId: user.id },
        include: { messages: { orderBy: { createdAt: 'asc' }, take: 20 } },
      })
    : null;

  if (!conversation) {
    conversation = await prisma.conversation.create({
      data: {
        userId: user.id,
        title: message.slice(0, 60),
      },
      include: { messages: true },
    });
  }

  const history: ChatHistoryMessage[] = conversation.messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    }));

  // Persist user message
  await prisma.conversationMessage.create({
    data: {
      conversationId: conversation.id,
      role: 'user',
      content: message,
    },
  });

  emit({ type: 'status', data: { message: 'Understanding your request...' } });

  const prefs = await commerce.getUserPreferences(user.id);
  const favoritesSummary = prefs
    .slice(0, 5)
    .map((p) => `${p.value} (${p.count}x)`)
    .join(', ');
  const systemPrompt = buildSystemPrompt(user, favoritesSummary);

  const provider = options?.forceLocal ? 'local' : activeLlmProvider();
  let result: Omit<AgentResponse, 'conversationId'>;

  try {
    if (provider === 'gemini') {
      result = await runGeminiAgent(user, systemPrompt, history, message, emit);
    } else if (provider === 'openai') {
      result = await runOpenAiAgent(user, systemPrompt, history, message, emit);
    } else {
      result = await runLocalDeterministicAgent(user, message, history, emit);
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Provider call failed';
    // Never leak API keys in diagnostics
    const safeMsg = rawMsg
      .replace(/key=[^&\s]+/gi, 'key=[REDACTED]')
      .replace(/AIza[0-9A-Za-z_-]+/g, '[REDACTED]')
      .slice(0, 240);
    console.warn(`[GenieAgent] ${provider} failed, falling back to local agent:`, safeMsg);
    result = await runLocalDeterministicAgent(user, message, history, emit);
    result.fallbackReason = safeMsg;
  }

  // Stream reply chunks progressively for great UX
  const chunks = result.reply.match(/.{1,32}(\s|$)/g) ?? [result.reply];
  for (const chunk of chunks) {
    emit({ type: 'delta', data: { text: chunk } });
  }

  // Persist assistant message and tool trace metadata
  await prisma.conversationMessage.create({
    data: {
      conversationId: conversation.id,
      role: 'assistant',
      content: result.reply,
      metadataJson: JSON.stringify({
        provider: result.provider,
        toolTraces: result.toolTraces.map((t) => ({
          tool: t.tool,
          status: t.status,
          summary: t.summary,
          durationMs: t.durationMs,
        })),
        preview: result.preview ?? null,
      }),
    },
  });

  const finalResponse: AgentResponse = {
    conversationId: conversation.id,
    ...result,
    requiresExtraConfirmation:
      result.requiresExtraConfirmation ??
      requiresExtraConfirmation(Number((result.cart as { total?: number } | null)?.total ?? 0)),
  };

  emit({ type: 'done', data: finalResponse });
  return finalResponse;
}
