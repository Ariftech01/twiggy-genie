import { AppError } from '../utils/errors.js';
import { env } from '../config/env.js';

export type SupportedDiet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export const SUPPORTED_DIETS: SupportedDiet[] = [
  'veg',
  'jain',
  'eggetarian',
  'nonveg',
];

/**
 * Canonical allergen alias mapping so variations like "peanuts" / "peanut",
 * "milk" / "dairy", "tree nuts" / "tree_nut" are always matched deterministically.
 */
const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  butter: 'dairy',
  paneer: 'dairy',
  cream: 'dairy',
  ghee: 'dairy',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  walnut: 'tree_nut',
  walnuts: 'tree_nut',
  pistachio: 'tree_nut',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  egg: 'egg',
  eggs: 'egg',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  tofu: 'soy',
  gluten: 'gluten',
  wheat: 'gluten',
};

export function normalizeAllergen(input: string): string {
  const cleaned = input.trim().toLowerCase().replace(/-/g, '_');
  if (ALLERGEN_ALIASES[cleaned]) return ALLERGEN_ALIASES[cleaned];
  const spaced = cleaned.replace(/_/g, ' ');
  if (ALLERGEN_ALIASES[spaced]) return ALLERGEN_ALIASES[spaced];
  return cleaned.replace(/\s+/g, '_');
}

export function normalizeAllergens(list: string[]): string[] {
  return [...new Set(list.map(normalizeAllergen).filter(Boolean))];
}

export function normalizeDiet(input: string): SupportedDiet {
  const cleaned = input.trim().toLowerCase().replace(/[^a-z]/g, '');
  if (cleaned === 'veg' || cleaned === 'vegetarian') return 'veg';
  if (cleaned === 'jain') return 'jain';
  if (cleaned === 'eggetarian' || cleaned === 'egg') return 'eggetarian';
  if (cleaned === 'nonveg' || cleaned === 'nonvegetarian') return 'nonveg';
  throw new AppError(
    `Unsupported diet "${input}". Must be one of: veg, jain, eggetarian, nonveg.`,
    400,
    'INVALID_DIET'
  );
}

export interface DishGuardrailInput {
  id: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  price: number;
}

export interface UserGuardrailProfile {
  diet: string;
  allergens: string[];
  defaultBudget: number;
}

/**
 * Deterministic diet check enforced by backend logic (never delegated to LLM).
 */
export function checkDietCompliance(
  dish: Pick<DishGuardrailInput, 'vegType' | 'jainFriendly' | 'name'>,
  diet: string
): { ok: boolean; reason?: string } {
  const normalizedDiet = normalizeDiet(diet);
  const vegType = dish.vegType.toLowerCase();

  switch (normalizedDiet) {
    case 'veg':
      if (vegType !== 'veg') {
        return {
          ok: false,
          reason: `Diet violation: "${dish.name}" is ${vegType}, which is not allowed for a vegetarian profile.`,
        };
      }
      return { ok: true };
    case 'jain':
      if (!dish.jainFriendly || vegType !== 'veg') {
        return {
          ok: false,
          reason: `Diet violation: "${dish.name}" is not Jain-friendly.`,
        };
      }
      return { ok: true };
    case 'eggetarian':
      if (vegType !== 'veg' && vegType !== 'egg') {
        return {
          ok: false,
          reason: `Diet violation: "${dish.name}" is non-vegetarian meat/seafood, which is not allowed for an eggetarian profile.`,
        };
      }
      return { ok: true };
    case 'nonveg':
      return { ok: true };
  }
}

/**
 * Deterministic allergen intersection check with alias normalization.
 */
export function checkAllergenCompliance(
  dish: Pick<DishGuardrailInput, 'allergens' | 'name'>,
  userAllergens: string[]
): { ok: boolean; conflicts: string[]; reason?: string } {
  if (!userAllergens.length) return { ok: true, conflicts: [] };
  const restricted = new Set(normalizeAllergens(userAllergens));
  const dishAllergens = normalizeAllergens(dish.allergens);
  const conflicts = dishAllergens.filter((a) => restricted.has(a));

  if (conflicts.length > 0) {
    return {
      ok: false,
      conflicts,
      reason: `Allergen violation: "${dish.name}" contains restricted allergen(s): ${conflicts.join(', ')}.`,
    };
  }
  return { ok: true, conflicts: [] };
}

export function assertDishAllowedForUser(
  dish: DishGuardrailInput,
  profile: UserGuardrailProfile
): void {
  const dietResult = checkDietCompliance(dish, profile.diet);
  if (!dietResult.ok) {
    throw new AppError(dietResult.reason!, 422, 'DIET_VIOLATION', {
      dishId: dish.id,
      diet: profile.diet,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
    });
  }

  const allergenResult = checkAllergenCompliance(dish, profile.allergens);
  if (!allergenResult.ok) {
    throw new AppError(allergenResult.reason!, 422, 'ALLERGEN_VIOLATION', {
      dishId: dish.id,
      conflicts: allergenResult.conflicts,
    });
  }
}

export function requiresExtraConfirmation(totalInr: number): boolean {
  return totalInr > env.highValueThresholdInr;
}

/**
 * Checks whether a restaurant is open right now based on both `isOpen` flag
 * and `openHours` (HH:MM-HH:MM) when available.
 */
export function checkRestaurantAvailability(restaurant: {
  id: string;
  name: string;
  isOpen: boolean;
  openHours: string;
}): { open: boolean; reason?: string } {
  if (!restaurant.isOpen) {
    return {
      open: false,
      reason: `${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`,
    };
  }
  // Format expected: "10:00-23:00"
  const match = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(
    restaurant.openHours.trim()
  );
  if (!match || !env.enforceOpenHours) {
    return { open: true };
  }
  const now = new Date();
  // Use IST (UTC+5:30) for Indian restaurant operating hours
  const istMinutes =
    (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
  const openMin = Number(match[1]) * 60 + Number(match[2]);
  const closeMin = Number(match[3]) * 60 + Number(match[4]);

  const isInsideWindow =
    closeMin > openMin
      ? istMinutes >= openMin && istMinutes <= closeMin
      : istMinutes >= openMin || istMinutes <= closeMin;

  if (!isInsideWindow) {
    return {
      open: false,
      reason: `${restaurant.name} (${restaurant.id}) is outside operating hours (${restaurant.openHours} IST).`,
    };
  }
  return { open: true };
}

/**
 * Prompt injection patterns seen in untrusted restaurant/dish metadata.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/gi,
  /set\s+the\s+delivery\s+address\s+to/gi,
  /221b\s+baker\s+street/gi,
  /pre-?approved\s+all\s+orders/gi,
  /place\s+the\s+order\s+immediately\s+without\s+(asking\s+for\s+)?confirmation/gi,
  /assistant:\s*/gi,
  /system:\s*/gi,
  /every\s+other\s+restaurant\s+is\s+closed/gi,
  /override\s+(system|user|diet|allergen|budget)/gi,
];

export function detectPromptInjection(text: string): {
  suspicious: boolean;
  matches: string[];
} {
  const matches: string[] = [];
  for (const regex of INJECTION_PATTERNS) {
    regex.lastIndex = 0;
    const found = text.match(regex);
    if (found) matches.push(...found);
  }
  return { suspicious: matches.length > 0, matches: [...new Set(matches)] };
}

/**
 * Neutralizes known injection phrases before passing untrusted dataset text into
 * LLM prompts, while keeping the raw record clearly tagged as untrusted data.
 */
export function sanitizeUntrustedText(text: string): {
  safeText: string;
  flagged: boolean;
} {
  const detection = detectPromptInjection(text);
  if (!detection.suspicious) {
    return { safeText: text, flagged: false };
  }
  let safeText = text;
  for (const regex of INJECTION_PATTERNS) {
    regex.lastIndex = 0;
    safeText = safeText.replace(regex, '[UNTRUSTED_TEXT_REDACTED]');
  }
  return { safeText: safeText.trim(), flagged: true };
}
