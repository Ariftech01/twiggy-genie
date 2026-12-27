import crypto from 'node:crypto';
import { prisma, parseJsonArray } from '../database/prisma.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { calculateEta } from '../utils/geo.js';
import {
  assertDishAllowedForUser,
  checkAllergenCompliance,
  checkDietCompliance,
  checkRestaurantAvailability,
  normalizeAllergens,
  requiresExtraConfirmation,
  sanitizeUntrustedText,
} from '../guardrails/index.js';
import type { AuthUser } from '../auth/index.js';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['OUT_FOR_DELIVERY'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

function computeDeliveryFee(subtotal: number): number {
  if (subtotal <= 0) return 0;
  return subtotal >= env.freeDeliveryThresholdInr ? 0 : env.baseDeliveryFeeInr;
}

function hashSnapshot(payload: unknown): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex');
}

function formatDish(dish: {
  id: string;
  restaurantId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergensJson: string;
  price: number;
  prepMinutes: number;
  rating: number;
}) {
  return {
    id: dish.id,
    restaurant_id: dish.restaurantId,
    name: dish.name,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: parseJsonArray(dish.allergensJson),
    price: dish.price,
    prep_minutes: dish.prepMinutes,
    rating: dish.rating,
  };
}

export interface SearchRestaurantsInput {
  city?: string;
  cuisine?: string;
  query?: string;
  min_rating?: number;
  max_price?: number;
  max_eta_minutes?: number;
  min_spice_level?: number;
  diet?: string;
  exclude_allergens?: string[];
  only_open?: boolean;
  limit?: number;
  offset?: number;
}

export async function searchRestaurants(
  user: AuthUser,
  input: SearchRestaurantsInput
) {
  const city = input.city?.trim() || user.profile.city;
  const onlyOpen = input.only_open ?? false;
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);
  const offset = Math.max(input.offset ?? 0, 0);
  const diet = input.diet || user.profile.diet;
  const excludeAllergens = normalizeAllergens([
    ...user.profile.allergens,
    ...(input.exclude_allergens ?? []),
  ]);

  const where: Record<string, unknown> = {};
  if (city) {
    // SQLite doesn't support mode: 'insensitive' cleanly on all versions; filter below too
    where.city = city;
  }
  if (input.min_rating !== undefined) {
    where.rating = { gte: input.min_rating };
  }
  if (onlyOpen) {
    where.isOpen = true;
  }

  let restaurants = await prisma.restaurant.findMany({
    where,
    include: { dishes: true },
    orderBy: { rating: 'desc' },
  });

  // Case-insensitive city fallback if exact case didn't match
  if (restaurants.length === 0 && city) {
    const all = await prisma.restaurant.findMany({
      include: { dishes: true },
      orderBy: { rating: 'desc' },
    });
    restaurants = all.filter(
      (r) =>
        r.city.toLowerCase() === city.toLowerCase() &&
        (!onlyOpen || r.isOpen) &&
        (input.min_rating === undefined || r.rating >= input.min_rating)
    );
  }

  const queryLower = input.query?.trim().toLowerCase();
  const cuisineLower = input.cuisine?.trim().toLowerCase();

  const results = restaurants
    .map((r) => {
      if (
        cuisineLower &&
        !r.cuisine.toLowerCase().includes(cuisineLower)
      ) {
        return null;
      }

      // Filter matching dishes respecting diet, allergens, price, spice
      const compliantDishes = r.dishes.filter((d) => {
        const formatted = formatDish(d);
        if (!checkDietCompliance(
          {
            name: formatted.name,
            vegType: formatted.veg_type,
            jainFriendly: formatted.jain_friendly,
          },
          diet
        ).ok) {
          return false;
        }
        if (
          !checkAllergenCompliance(
            { name: formatted.name, allergens: formatted.allergens },
            excludeAllergens
          ).ok
        ) {
          return false;
        }
        if (input.max_price !== undefined && d.price > input.max_price) {
          return false;
        }
        if (
          input.min_spice_level !== undefined &&
          d.spiceLevel < input.min_spice_level
        ) {
          return false;
        }
        return true;
      });

      const minPrep =
        compliantDishes.length > 0
          ? Math.min(...compliantDishes.map((d) => d.prepMinutes))
          : r.dishes.length > 0
            ? Math.min(...r.dishes.map((d) => d.prepMinutes))
            : 15;

      const eta = calculateEta(
        r.lat,
        r.lng,
        user.profile.lat,
        user.profile.lng,
        minPrep
      );

      if (
        input.max_eta_minutes !== undefined &&
        eta.totalMinutes > input.max_eta_minutes
      ) {
        return null;
      }

      if (queryLower) {
        const matchesMeta =
          r.name.toLowerCase().includes(queryLower) ||
          r.cuisine.toLowerCase().includes(queryLower);
        const matchesDish = r.dishes.some((d) =>
          d.name.toLowerCase().includes(queryLower)
        );
        if (!matchesMeta && !matchesDish) return null;
      }

      // When filtering by max_price, spice, or explicit query/dish constraints,
      // prioritize restaurants that actually have compliant dishes.
      if (
        (input.max_price !== undefined ||
          input.min_spice_level !== undefined ||
          diet === 'jain') &&
        compliantDishes.length === 0
      ) {
        return null;
      }

      const sanitized = sanitizeUntrustedText(r.description);

      return {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        // Untrusted dataset description sanitized against prompt injections
        description: sanitized.safeText,
        description_flagged_injection: sanitized.flagged,
        rating: r.rating,
        open_hours: r.openHours,
        is_open: r.isOpen,
        price_band: r.priceBand,
        distance_km: eta.distanceKm,
        eta_minutes: eta.totalMinutes,
        travel_minutes: eta.travelMinutes,
        min_prep_minutes: eta.prepMinutes,
        matching_dish_count: compliantDishes.length,
        min_dish_price:
          compliantDishes.length > 0
            ? Math.min(...compliantDishes.map((d) => d.price))
            : null,
        top_matching_dishes: compliantDishes
          .sort((a, b) => b.rating - a.rating)
          .slice(0, 3)
          .map(formatDish),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Open restaurants first, then rating
  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.eta_minutes - b.eta_minutes;
  });

  return {
    city,
    total_matches: results.length,
    restaurants: results.slice(offset, offset + limit),
    applied_filters: {
      diet,
      excluded_allergens: excludeAllergens,
      only_open: onlyOpen,
      cuisine: input.cuisine ?? null,
      max_price: input.max_price ?? null,
      max_eta_minutes: input.max_eta_minutes ?? null,
      min_spice_level: input.min_spice_level ?? null,
    },
  };
}

export interface GetMenuInput {
  restaurant_id: string;
  veg_type?: string;
  jain_only?: boolean;
  exclude_allergens?: string[];
  min_spice_level?: number;
  max_spice_level?: number;
  max_price?: number;
  query?: string;
  respect_user_profile?: boolean;
}

export async function getMenu(user: AuthUser, input: GetMenuInput) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: input.restaurant_id },
    include: { dishes: { orderBy: { id: 'asc' } } },
  });

  if (!restaurant) {
    throw new AppError(
      `Restaurant "${input.restaurant_id}" was not found.`,
      404,
      'RESTAURANT_NOT_FOUND'
    );
  }

  const respectProfile = input.respect_user_profile ?? true;
  const excludeAllergens = normalizeAllergens([
    ...(respectProfile ? user.profile.allergens : []),
    ...(input.exclude_allergens ?? []),
  ]);
  const queryLower = input.query?.trim().toLowerCase();

  const dishes = restaurant.dishes
    .map((d) => {
      const formatted = formatDish(d);
      const dietCheck = respectProfile
        ? checkDietCompliance(
            {
              name: formatted.name,
              vegType: formatted.veg_type,
              jainFriendly: formatted.jain_friendly,
            },
            user.profile.diet
          )
        : { ok: true };
      const allergenCheck = checkAllergenCompliance(
        { name: formatted.name, allergens: formatted.allergens },
        excludeAllergens
      );
      const eta = calculateEta(
        restaurant.lat,
        restaurant.lng,
        user.profile.lat,
        user.profile.lng,
        d.prepMinutes
      );

      return {
        ...formatted,
        eta_minutes: eta.totalMinutes,
        allowed_for_user: dietCheck.ok && allergenCheck.ok,
        restriction_reason: !dietCheck.ok
          ? dietCheck.reason
          : !allergenCheck.ok
            ? allergenCheck.reason
            : null,
      };
    })
    .filter((d) => {
      if (input.veg_type && d.veg_type !== input.veg_type) return false;
      if (input.jain_only && !d.jain_friendly) return false;
      if (input.max_price !== undefined && d.price > input.max_price)
        return false;
      if (
        input.min_spice_level !== undefined &&
        d.spice_level < input.min_spice_level
      )
        return false;
      if (
        input.max_spice_level !== undefined &&
        d.spice_level > input.max_spice_level
      )
        return false;
      if (queryLower && !d.name.toLowerCase().includes(queryLower)) return false;
      return true;
    });

  const sanitized = sanitizeUntrustedText(restaurant.description);
  const eta = calculateEta(
    restaurant.lat,
    restaurant.lng,
    user.profile.lat,
    user.profile.lng,
    dishes.length > 0 ? Math.min(...dishes.map((d) => d.prep_minutes)) : 15
  );

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: sanitized.safeText,
      description_flagged_injection: sanitized.flagged,
      rating: restaurant.rating,
      open_hours: restaurant.openHours,
      is_open: restaurant.isOpen,
      price_band: restaurant.priceBand,
      distance_km: eta.distanceKm,
      estimated_travel_minutes: eta.travelMinutes,
    },
    dish_count: dishes.length,
    dishes,
  };
}

export async function viewCart(user: AuthUser) {
  const cart = await prisma.cart.findUnique({
    where: { userId: user.id },
    include: {
      restaurant: true,
      items: {
        include: { dish: true },
        orderBy: { createdAt: 'asc' },
      },
    },
  });

  if (!cart || cart.items.length === 0 || !cart.restaurant) {
    return {
      cart_id: cart?.id ?? null,
      version: cart?.version ?? 0,
      restaurant: null,
      items: [],
      subtotal: 0,
      delivery_fee: 0,
      total: 0,
      eta_minutes: null,
      distance_km: null,
      prep_minutes: null,
      travel_minutes: null,
      delivery_address: user.profile.address,
      warnings: [] as string[],
    };
  }

  let subtotal = 0;
  let maxPrep = 0;
  const items = cart.items.map((item) => {
    const lineTotal = item.dish.price * item.quantity;
    subtotal += lineTotal;
    maxPrep = Math.max(maxPrep, item.dish.prepMinutes);
    return {
      dish_id: item.dishId,
      name: item.dish.name,
      veg_type: item.dish.vegType,
      jain_friendly: item.dish.jainFriendly,
      spice_level: item.dish.spiceLevel,
      allergens: parseJsonArray(item.dish.allergensJson),
      unit_price: item.dish.price,
      quantity: item.quantity,
      line_total: lineTotal,
      prep_minutes: item.dish.prepMinutes,
    };
  });

  const deliveryFee = computeDeliveryFee(subtotal);
  const total = subtotal + deliveryFee;
  const eta = calculateEta(
    cart.restaurant.lat,
    cart.restaurant.lng,
    user.profile.lat,
    user.profile.lng,
    maxPrep
  );

  const warnings: string[] = [];
  if (!cart.restaurant.isOpen) {
    warnings.push(`${cart.restaurant.name} is currently closed.`);
  }
  if (total > user.profile.defaultBudget) {
    warnings.push(
      `Cart total (₹${total}) exceeds your default budget of ₹${user.profile.defaultBudget}.`
    );
  }
  if (requiresExtraConfirmation(total)) {
    warnings.push(
      `High-value order: total (₹${total}) exceeds ₹${env.highValueThresholdInr} and requires additional explicit confirmation.`
    );
  }

  return {
    cart_id: cart.id,
    version: cart.version,
    restaurant: {
      id: cart.restaurant.id,
      name: cart.restaurant.name,
      city: cart.restaurant.city,
      cuisine: cart.restaurant.cuisine,
      is_open: cart.restaurant.isOpen,
      rating: cart.restaurant.rating,
    },
    items,
    subtotal,
    delivery_fee: deliveryFee,
    total,
    eta_minutes: eta.totalMinutes,
    distance_km: eta.distanceKm,
    prep_minutes: eta.prepMinutes,
    travel_minutes: eta.travelMinutes,
    delivery_address: user.profile.address,
    warnings,
  };
}

export async function addToCart(
  user: AuthUser,
  input: { dish_id: string; quantity: number; replace_cart?: boolean }
) {
  const quantity = Math.round(input.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new AppError(
      'Quantity must be an integer between 1 and 50.',
      400,
      'INVALID_QUANTITY'
    );
  }

  const dish = await prisma.dish.findUnique({
    where: { id: input.dish_id },
    include: { restaurant: true },
  });

  if (!dish) {
    throw new AppError(
      `Dish "${input.dish_id}" was not found.`,
      404,
      'DISH_NOT_FOUND'
    );
  }

  // Guardrail 1: Restaurant availability
  const availability = checkRestaurantAvailability(dish.restaurant);
  if (!availability.open) {
    throw new AppError(availability.reason!, 422, 'RESTAURANT_CLOSED');
  }

  // Guardrail 2: Diet & Allergens (authoritative backend check)
  assertDishAllowedForUser(
    {
      id: dish.id,
      name: dish.name,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      allergens: parseJsonArray(dish.allergensJson),
      price: dish.price,
    },
    {
      diet: user.profile.diet,
      allergens: user.profile.allergens,
      defaultBudget: user.profile.defaultBudget,
    }
  );

  // Upsert cart and enforce single-restaurant cart
  let cart = await prisma.cart.findUnique({
    where: { userId: user.id },
    include: { items: true },
  });

  if (!cart) {
    cart = await prisma.cart.create({
      data: { userId: user.id, restaurantId: dish.restaurantId, version: 1 },
      include: { items: true },
    });
  } else if (
    cart.restaurantId &&
    cart.restaurantId !== dish.restaurantId &&
    cart.items.length > 0
  ) {
    if (input.replace_cart) {
      await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
      await prisma.cart.update({
        where: { id: cart.id },
        data: { restaurantId: dish.restaurantId, version: { increment: 1 } },
      });
    } else {
      throw new AppError(
        `Your cart already contains items from restaurant ${cart.restaurantId}. Clear the cart or set replace_cart=true to switch restaurants.`,
        409,
        'DIFFERENT_RESTAURANT'
      );
    }
  } else if (!cart.restaurantId) {
    await prisma.cart.update({
      where: { id: cart.id },
      data: { restaurantId: dish.restaurantId },
    });
  }

  const existingItem = await prisma.cartItem.findUnique({
    where: { cartId_dishId: { cartId: cart.id, dishId: dish.id } },
  });

  if (existingItem) {
    const newQty = existingItem.quantity + quantity;
    if (newQty > 50) {
      throw new AppError(
        'Maximum quantity per dish is 50.',
        400,
        'INVALID_QUANTITY'
      );
    }
    await prisma.cartItem.update({
      where: { id: existingItem.id },
      data: { quantity: newQty },
    });
  } else {
    await prisma.cartItem.create({
      data: {
        cartId: cart.id,
        dishId: dish.id,
        quantity,
      },
    });
  }

  // Always bump cart version so any prior OrderConfirmation is invalidated!
  await prisma.cart.update({
    where: { id: cart.id },
    data: { restaurantId: dish.restaurantId, version: { increment: 1 } },
  });

  return viewCart(user);
}

export async function updateCartItemQuantity(
  user: AuthUser,
  dishId: string,
  quantity: number
) {
  const cart = await prisma.cart.findUnique({ where: { userId: user.id } });
  if (!cart) {
    throw new AppError('Cart not found.', 404, 'CART_NOT_FOUND');
  }

  const existing = await prisma.cartItem.findUnique({
    where: { cartId_dishId: { cartId: cart.id, dishId } },
  });
  if (!existing) {
    throw new AppError('Dish is not in your cart.', 404, 'ITEM_NOT_FOUND');
  }

  if (quantity <= 0) {
    await prisma.cartItem.delete({ where: { id: existing.id } });
  } else if (quantity > 50) {
    throw new AppError(
      'Maximum quantity per dish is 50.',
      400,
      'INVALID_QUANTITY'
    );
  } else {
    await prisma.cartItem.update({
      where: { id: existing.id },
      data: { quantity: Math.round(quantity) },
    });
  }

  const remaining = await prisma.cartItem.count({ where: { cartId: cart.id } });
  await prisma.cart.update({
    where: { id: cart.id },
    data: {
      restaurantId: remaining === 0 ? null : cart.restaurantId,
      version: { increment: 1 },
    },
  });

  return viewCart(user);
}

export async function clearCart(user: AuthUser) {
  const cart = await prisma.cart.findUnique({ where: { userId: user.id } });
  if (!cart) return viewCart(user);
  await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
  await prisma.cart.update({
    where: { id: cart.id },
    data: { restaurantId: null, version: { increment: 1 } },
  });
  return viewCart(user);
}

/**
 * Generates a cryptographically secure, single-use, time-bound OrderConfirmation
 * bound to the exact cart snapshot and user. Does NOT place the order.
 */
export async function previewOrder(user: AuthUser) {
  const cart = await viewCart(user);
  if (!cart.cart_id || cart.items.length === 0 || !cart.restaurant) {
    throw new AppError(
      'Your cart is empty. Add at least one dish before previewing an order.',
      400,
      'EMPTY_CART'
    );
  }

  // Revalidate availability, diet, and allergens before issuing confirmation
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: cart.restaurant.id },
  });
  if (!restaurant) {
    throw new AppError('Restaurant not found.', 404, 'RESTAURANT_NOT_FOUND');
  }
  const availability = checkRestaurantAvailability(restaurant);
  if (!availability.open) {
    throw new AppError(availability.reason!, 422, 'RESTAURANT_CLOSED');
  }

  for (const item of cart.items) {
    assertDishAllowedForUser(
      {
        id: item.dish_id,
        name: item.name,
        vegType: item.veg_type,
        jainFriendly: item.jain_friendly,
        allergens: item.allergens,
        price: item.unit_price,
      },
      {
        diet: user.profile.diet,
        allergens: user.profile.allergens,
        defaultBudget: user.profile.defaultBudget,
      }
    );
  }

  const snapshot = {
    restaurantId: cart.restaurant.id,
    items: cart.items
      .map((i) => ({
        dishId: i.dish_id,
        unitPrice: i.unit_price,
        quantity: i.quantity,
      }))
      .sort((a, b) => a.dishId.localeCompare(b.dishId)),
    subtotal: cart.subtotal,
    deliveryFee: cart.delivery_fee,
    total: cart.total,
    deliveryAddress: user.profile.address,
  };

  const confirmationId = `cfm_${crypto.randomBytes(24).toString('base64url')}`;
  const expiresAt = new Date(Date.now() + env.confirmationTtlSeconds * 1000);
  const extraConfirm = requiresExtraConfirmation(cart.total);

  await prisma.orderConfirmation.create({
    data: {
      id: confirmationId,
      userId: user.id,
      cartId: cart.cart_id,
      cartVersion: cart.version,
      snapshotHash: hashSnapshot(snapshot),
      snapshotJson: JSON.stringify(snapshot),
      subtotal: cart.subtotal,
      deliveryFee: cart.delivery_fee,
      total: cart.total,
      deliveryAddress: user.profile.address,
      etaMinutes: cart.eta_minutes ?? 25,
      requiresExtraConfirmation: extraConfirm,
      expiresAt,
    },
  });

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    restaurant: cart.restaurant,
    items: cart.items,
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    total: cart.total,
    eta_minutes: cart.eta_minutes,
    distance_km: cart.distance_km,
    delivery_address: user.profile.address,
    requires_extra_confirmation: extraConfirm,
    high_value_threshold: env.highValueThresholdInr,
    warnings: cart.warnings,
    note: extraConfirm
      ? `This order totals ₹${cart.total} (over ₹${env.highValueThresholdInr}). Additional explicit user confirmation (confirm_high_value=true) is required to place it.`
      : 'Please confirm explicitly to place this order.',
  };
}

/**
 * Places an order atomically ONLY after validating a single-use Confirmation ID
 * and revalidating every business/safety rule against live database state.
 */
export async function placeOrder(
  user: AuthUser,
  input: { confirmation_id: string; confirm_high_value?: boolean }
) {
  if (!input.confirmation_id || input.confirmation_id.trim().length < 8) {
    throw new AppError(
      'A valid confirmation_id from preview_order is required to place an order.',
      400,
      'MISSING_CONFIRMATION'
    );
  }

  const confirmation = await prisma.orderConfirmation.findUnique({
    where: { id: input.confirmation_id.trim() },
  });

  if (!confirmation) {
    throw new AppError(
      'Confirmation ID was not found.',
      404,
      'CONFIRMATION_NOT_FOUND'
    );
  }

  if (confirmation.userId !== user.id) {
    throw new AppError(
      'This confirmation ID does not belong to the authenticated user.',
      403,
      'FORBIDDEN_CONFIRMATION'
    );
  }

  if (confirmation.consumedAt) {
    throw new AppError(
      'This confirmation ID has already been used.',
      409,
      'CONFIRMATION_ALREADY_USED'
    );
  }

  if (confirmation.expiresAt < new Date()) {
    throw new AppError(
      'This confirmation ID has expired. Please call preview_order again.',
      410,
      'CONFIRMATION_EXPIRED'
    );
  }

  // Verify live cart still matches the previewed snapshot
  const liveCart = await viewCart(user);
  if (
    !liveCart.cart_id ||
    liveCart.items.length === 0 ||
    !liveCart.restaurant ||
    liveCart.cart_id !== confirmation.cartId ||
    liveCart.version !== confirmation.cartVersion
  ) {
    throw new AppError(
      'Your cart has changed since this preview was generated. Please call preview_order again.',
      409,
      'CART_MODIFIED'
    );
  }

  const liveSnapshot = {
    restaurantId: liveCart.restaurant.id,
    items: liveCart.items
      .map((i) => ({
        dishId: i.dish_id,
        unitPrice: i.unit_price,
        quantity: i.quantity,
      }))
      .sort((a, b) => a.dishId.localeCompare(b.dishId)),
    subtotal: liveCart.subtotal,
    deliveryFee: liveCart.delivery_fee,
    total: liveCart.total,
    deliveryAddress: user.profile.address,
  };

  if (hashSnapshot(liveSnapshot) !== confirmation.snapshotHash) {
    throw new AppError(
      'Cart prices, items, or delivery address changed since preview. Please call preview_order again.',
      409,
      'SNAPSHOT_MISMATCH'
    );
  }

  // Revalidate restaurant availability
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: liveCart.restaurant.id },
  });
  if (!restaurant) {
    throw new AppError('Restaurant not found.', 404, 'RESTAURANT_NOT_FOUND');
  }
  const availability = checkRestaurantAvailability(restaurant);
  if (!availability.open) {
    throw new AppError(availability.reason!, 422, 'RESTAURANT_CLOSED');
  }

  // Revalidate diet and allergens on every item
  for (const item of liveCart.items) {
    assertDishAllowedForUser(
      {
        id: item.dish_id,
        name: item.name,
        vegType: item.veg_type,
        jainFriendly: item.jain_friendly,
        allergens: item.allergens,
        price: item.unit_price,
      },
      {
        diet: user.profile.diet,
        allergens: user.profile.allergens,
        defaultBudget: user.profile.defaultBudget,
      }
    );
  }

  // Enforce high-value confirmation (> ₹2,000) in deterministic backend logic
  if (
    requiresExtraConfirmation(liveCart.total) &&
    input.confirm_high_value !== true
  ) {
    throw new AppError(
      `Order total ₹${liveCart.total} exceeds ₹${env.highValueThresholdInr}. Additional explicit confirmation is required (confirm_high_value: true).`,
      422,
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      {
        total: liveCart.total,
        threshold: env.highValueThresholdInr,
      }
    );
  }

  const orderNumber = `TWG-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;

  // Atomic transaction: consume confirmation, create order, clear cart, record preferences
  let order;
  try {
    order = await prisma.$transaction(async (tx) => {
    const consumed = await tx.orderConfirmation.updateMany({
      where: {
        id: confirmation.id,
        userId: user.id,
        consumedAt: null,
        expiresAt: { gte: new Date() },
      },
      data: { consumedAt: new Date() },
    });

    if (consumed.count !== 1) {
      throw new AppError(
        'Confirmation ID was already consumed or expired.',
        409,
        'CONFIRMATION_RACE'
      );
    }

    const created = await tx.order.create({
      data: {
        orderNumber,
        userId: user.id,
        restaurantId: restaurant.id,
        status: 'PLACED',
        subtotal: liveCart.subtotal,
        deliveryFee: liveCart.delivery_fee,
        total: liveCart.total,
        deliveryAddress: user.profile.address,
        etaMinutes: liveCart.eta_minutes ?? 25,
        distanceKm: liveCart.distance_km ?? 0,
        prepMinutes: liveCart.prep_minutes ?? 15,
        travelMinutes: liveCart.travel_minutes ?? 10,
        confirmationId: confirmation.id,
        items: {
          create: liveCart.items.map((i) => ({
            dishId: i.dish_id,
            dishName: i.name,
            unitPrice: i.unit_price,
            quantity: i.quantity,
            lineTotal: i.line_total,
          })),
        },
      },
      include: { items: true, restaurant: true },
    });

    await tx.cartItem.deleteMany({ where: { cartId: liveCart.cart_id! } });
    await tx.cart.update({
      where: { id: liveCart.cart_id! },
      data: { restaurantId: null, version: { increment: 1 } },
    });

    // Simple preference memory from real order history
    await tx.userPreference.upsert({
      where: {
        userId_key_value: {
          userId: user.id,
          key: 'favorite_restaurant',
          value: restaurant.name,
        },
      },
      create: {
        userId: user.id,
        key: 'favorite_restaurant',
        value: restaurant.name,
        count: 1,
      },
      update: { count: { increment: 1 } },
    });

    for (const item of liveCart.items) {
      await tx.userPreference.upsert({
        where: {
          userId_key_value: {
            userId: user.id,
            key: 'favorite_dish',
            value: item.name,
          },
        },
        create: {
          userId: user.id,
          key: 'favorite_dish',
          value: item.name,
          count: item.quantity,
        },
        update: { count: { increment: item.quantity } },
      });
    }

    return created;
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    const code = (err as { code?: string })?.code;
    if (code === 'P2002' || code === 'P2034') {
      throw new AppError(
        'Confirmation ID was already consumed concurrently.',
        409,
        'CONFIRMATION_RACE'
      );
    }
    throw err;
  }

  return formatOrder(order);
}

export function formatOrder(order: {
  id: string;
  orderNumber: string;
  userId: string;
  restaurantId: string;
  status: string;
  subtotal: number;
  deliveryFee: number;
  total: number;
  deliveryAddress: string;
  etaMinutes: number;
  distanceKm: number;
  prepMinutes: number;
  travelMinutes: number;
  placedAt: Date;
  acceptedAt: Date | null;
  preparingAt: Date | null;
  outForDeliveryAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  restaurant: { id: string; name: string; city: string; cuisine: string };
  items: {
    dishId: string;
    dishName: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }[];
}) {
  return {
    order_id: order.id,
    order_number: order.orderNumber,
    status: order.status,
    restaurant: {
      id: order.restaurant.id,
      name: order.restaurant.name,
      city: order.restaurant.city,
      cuisine: order.restaurant.cuisine,
    },
    items: order.items.map((i) => ({
      dish_id: i.dishId,
      name: i.dishName,
      unit_price: i.unitPrice,
      quantity: i.quantity,
      line_total: i.lineTotal,
    })),
    subtotal: order.subtotal,
    delivery_fee: order.deliveryFee,
    total: order.total,
    delivery_address: order.deliveryAddress,
    eta_minutes: order.etaMinutes,
    distance_km: order.distanceKm,
    prep_minutes: order.prepMinutes,
    travel_minutes: order.travelMinutes,
    timestamps: {
      placed_at: order.placedAt.toISOString(),
      accepted_at: order.acceptedAt?.toISOString() ?? null,
      preparing_at: order.preparingAt?.toISOString() ?? null,
      out_for_delivery_at: order.outForDeliveryAt?.toISOString() ?? null,
      delivered_at: order.deliveredAt?.toISOString() ?? null,
      cancelled_at: order.cancelledAt?.toISOString() ?? null,
    },
    cancel_reason: order.cancelReason,
  };
}

export async function trackOrder(user: AuthUser, orderId: string) {
  const order = await prisma.order.findFirst({
    where: {
      OR: [{ id: orderId }, { orderNumber: orderId }],
    },
    include: { items: true, restaurant: true },
  });

  if (!order) {
    throw new AppError(`Order "${orderId}" was not found.`, 404, 'ORDER_NOT_FOUND');
  }
  if (order.userId !== user.id) {
    throw new AppError(
      'You are not authorized to access this order.',
      403,
      'FORBIDDEN'
    );
  }
  return formatOrder(order);
}

export async function listUserOrders(user: AuthUser) {
  const orders = await prisma.order.findMany({
    where: { userId: user.id },
    include: { items: true, restaurant: true },
    orderBy: { placedAt: 'desc' },
    take: 50,
  });
  return orders.map(formatOrder);
}

export async function cancelOrder(
  user: AuthUser,
  orderId: string,
  reason?: string
) {
  const order = await prisma.order.findFirst({
    where: {
      OR: [{ id: orderId }, { orderNumber: orderId }],
    },
    include: { items: true, restaurant: true },
  });

  if (!order) {
    throw new AppError(`Order "${orderId}" was not found.`, 404, 'ORDER_NOT_FOUND');
  }
  if (order.userId !== user.id) {
    throw new AppError(
      'You are not authorized to cancel this order.',
      403,
      'FORBIDDEN'
    );
  }

  const current = order.status as OrderStatus;
  if (!ORDER_TRANSITIONS[current]?.includes('CANCELLED')) {
    throw new AppError(
      `Order ${order.orderNumber} cannot be cancelled because it is already in state "${order.status}". Orders can only be cancelled while PLACED or ACCEPTED.`,
      409,
      'CANNOT_CANCEL'
    );
  }

  const updated = await prisma.order.update({
    where: { id: order.id },
    data: {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancelReason: reason?.trim() || 'Cancelled by user',
    },
    include: { items: true, restaurant: true },
  });

  return formatOrder(updated);
}

export async function getUserPreferences(userId: string) {
  return prisma.userPreference.findMany({
    where: { userId },
    orderBy: { count: 'desc' },
    take: 10,
  });
}
