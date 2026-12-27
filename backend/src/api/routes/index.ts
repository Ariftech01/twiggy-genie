import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  createEvalToken,
  loginUser,
  registerUser,
  revokeBearerToken,
  updateUserProfile,
} from '../../auth/index.js';
import { requireAuth } from '../middleware/auth.js';
import * as commerce from '../../commerce/index.js';
import { handleMcpHttpRequest } from '../../mcp/server.js';
import { runGenieAgent } from '../../agent/orchestration/agent.js';
import { orderEvents } from '../../simulator/index.js';
import { prisma, parseJsonArray } from '../../database/prisma.js';
import { activeLlmProvider, env } from '../../config/env.js';

function resolveAllowedOrigin(requestOrigin?: string): string {
  const allowed = env.corsOrigin.split(',').map((s) => s.trim());
  if (allowed.includes('*')) return requestOrigin || '*';
  if (requestOrigin && allowed.includes(requestOrigin)) return requestOrigin;
  return allowed[0] || '';
}

export async function registerRoutes(app: FastifyInstance) {
  // Health check
  app.get('/api/health', async () => {
    const [restaurantCount, dishCount] = await Promise.all([
      prisma.restaurant.count(),
      prisma.dish.count(),
    ]);
    return {
      status: 'ok',
      service: 'twiggy-genie-backend',
      llm_provider: activeLlmProvider(),
      mcp_endpoint: '/mcp',
      dataset: {
        restaurants: restaurantCount,
        dishes: dishCount,
      },
      timestamp: new Date().toISOString(),
    };
  });

  // --- AUTH ROUTES (M1) ---
  app.post('/api/auth/register', async (request, reply) => {
    const schema = z.object({
      name: z.string().min(2).max(100),
      email: z.string().email(),
      password: z.string().min(6).max(128),
      address: z.string().max(250).optional(),
      city: z.string().max(60).optional(),
      diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
      allergens: z.array(z.string()).optional(),
      defaultBudget: z.number().positive().max(100000).optional(),
    });
    const body = schema.parse(request.body);
    const result = await registerUser(body);
    return reply.code(201).send(result);
  });

  app.post('/api/auth/login', async (request) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(1),
    });
    const body = schema.parse(request.body);
    return loginUser(body);
  });

  app.post('/api/auth/logout', async (request) => {
    await revokeBearerToken(request.headers.authorization);
    return { ok: true };
  });

  // REQUIRED EVALUATION CONTRACT: POST /api/eval/token
  app.post('/api/eval/token', async (request, reply) => {
    const schema = z.object({
      diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
      allergens: z.array(z.string()).optional().default([]),
      city: z.string().min(2).max(60).default('Bengaluru'),
      budget: z.number().positive().max(100000).optional().default(500),
      address: z.string().max(250).optional(),
    });
    const body = schema.parse(request.body);
    const { token } = await createEvalToken(body);
    return reply.code(201).send({ token });
  });

  // Profile
  app.get('/api/profile', { preHandler: [requireAuth] }, async (request) => {
    const user = request.authUser!;
    const preferences = await commerce.getUserPreferences(user.id);
    return { user, preferences };
  });

  app.put('/api/profile', { preHandler: [requireAuth] }, async (request) => {
    const schema = z.object({
      name: z.string().min(2).max(100).optional(),
      address: z.string().min(2).max(250).optional(),
      city: z.string().min(2).max(60).optional(),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
      diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
      allergens: z.array(z.string()).optional(),
      defaultBudget: z.number().positive().max(100000).optional(),
    });
    const body = schema.parse(request.body);
    const updated = await updateUserProfile(request.authUser!.id, body);
    return { user: updated };
  });

  // --- COMMERCE API (M2) ---
  app.get('/api/restaurants', { preHandler: [requireAuth] }, async (request) => {
    const q = request.query as Record<string, string | undefined>;
    return commerce.searchRestaurants(request.authUser!, {
      city: q.city,
      cuisine: q.cuisine,
      query: q.query,
      min_rating: q.min_rating ? Number(q.min_rating) : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
      min_spice_level: q.min_spice_level ? Number(q.min_spice_level) : undefined,
      diet: q.diet,
      exclude_allergens: q.exclude_allergens
        ? q.exclude_allergens.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined,
      only_open: q.only_open === 'true',
      limit: q.limit ? Number(q.limit) : 40,
      offset: q.offset ? Number(q.offset) : 0,
    });
  });

  app.get(
    '/api/restaurants/:id/menu',
    { preHandler: [requireAuth] },
    async (request) => {
      const { id } = request.params as { id: string };
      const q = request.query as Record<string, string | undefined>;
      return commerce.getMenu(request.authUser!, {
        restaurant_id: id,
        veg_type: q.veg_type,
        jain_only: q.jain_only === 'true',
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_spice_level: q.min_spice_level ? Number(q.min_spice_level) : undefined,
        max_spice_level: q.max_spice_level ? Number(q.max_spice_level) : undefined,
        query: q.query,
        respect_user_profile: q.respect_user_profile !== 'false',
      });
    }
  );

  // Cart
  app.get('/api/cart', { preHandler: [requireAuth] }, async (request) => {
    return commerce.viewCart(request.authUser!);
  });

  app.post('/api/cart/items', { preHandler: [requireAuth] }, async (request) => {
    const schema = z.object({
      dish_id: z.string().min(1),
      quantity: z.number().int().min(1).max(50).default(1),
      replace_cart: z.boolean().optional(),
    });
    const body = schema.parse(request.body);
    return commerce.addToCart(request.authUser!, body);
  });

  app.patch(
    '/api/cart/items/:dishId',
    { preHandler: [requireAuth] },
    async (request) => {
      const { dishId } = request.params as { dishId: string };
      const schema = z.object({ quantity: z.number().int().min(0).max(50) });
      const body = schema.parse(request.body);
      return commerce.updateCartItemQuantity(
        request.authUser!,
        dishId,
        body.quantity
      );
    }
  );

  app.delete('/api/cart', { preHandler: [requireAuth] }, async (request) => {
    return commerce.clearCart(request.authUser!);
  });

  // Orders
  app.post(
    '/api/orders/preview',
    { preHandler: [requireAuth] },
    async (request) => {
      return commerce.previewOrder(request.authUser!);
    }
  );

  app.post('/api/orders', { preHandler: [requireAuth] }, async (request, reply) => {
    const schema = z.object({
      confirmation_id: z.string().min(8),
      confirm_high_value: z.boolean().optional(),
    });
    const body = schema.parse(request.body);
    const order = await commerce.placeOrder(request.authUser!, body);
    return reply.code(201).send(order);
  });

  app.get('/api/orders', { preHandler: [requireAuth] }, async (request) => {
    const orders = await commerce.listUserOrders(request.authUser!);
    return { orders };
  });

  app.get('/api/orders/:id', { preHandler: [requireAuth] }, async (request) => {
    const { id } = request.params as { id: string };
    return commerce.trackOrder(request.authUser!, id);
  });

  app.post(
    '/api/orders/:id/cancel',
    { preHandler: [requireAuth] },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { reason?: string };
      return commerce.cancelOrder(request.authUser!, id, body.reason);
    }
  );

  // Live order tracking SSE (G3)
  app.get(
    '/api/orders/:id/stream',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const initial = await commerce.trackOrder(request.authUser!, id);

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': resolveAllowedOrigin(request.headers.origin),
      });

      const send = (payload: unknown) => {
        reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`);
      };

      send(initial);

      const listener = (updated: unknown) => send(updated);
      orderEvents.on(`order:${initial.order_id}`, listener);
      orderEvents.on(`order:${initial.order_number}`, listener);

      const heartbeat = setInterval(() => {
        reply.raw.write(': keepalive\n\n');
      }, 15000);

      request.raw.on('close', () => {
        clearInterval(heartbeat);
        orderEvents.off(`order:${initial.order_id}`, listener);
        orderEvents.off(`order:${initial.order_number}`, listener);
      });
    }
  );

  // --- GENIE AGENT (M4) ---
  app.get(
    '/api/conversations',
    { preHandler: [requireAuth] },
    async (request) => {
      const conversations = await prisma.conversation.findMany({
        where: { userId: request.authUser!.id },
        orderBy: { updatedAt: 'desc' },
        take: 20,
        include: { messages: { orderBy: { createdAt: 'asc' }, take: 50 } },
      });
      return {
        conversations: conversations.map((c) => ({
          id: c.id,
          title: c.title,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
          messages: c.messages.map((m) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            metadata: m.metadataJson ? JSON.parse(m.metadataJson) : null,
            createdAt: m.createdAt,
          })),
        })),
      };
    }
  );

  app.post('/api/agent/chat', { preHandler: [requireAuth] }, async (request, reply) => {
    const schema = z.object({
      message: z.string().min(1).max(2000),
      conversationId: z.string().optional(),
      stream: z.boolean().optional().default(true),
    });
    const body = schema.parse(request.body);

    if (!body.stream) {
      return runGenieAgent(request.authUser!, body.message, {
        conversationId: body.conversationId,
      });
    }

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': resolveAllowedOrigin(request.headers.origin),
    });

    const writeEvent = (event: string, data: unknown) => {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      await runGenieAgent(request.authUser!, body.message, {
        conversationId: body.conversationId,
        onEvent: (ev) => writeEvent(ev.type, ev.data),
      });
    } catch (err) {
      writeEvent('error', {
        message: err instanceof Error ? err.message : 'Agent error',
      });
    } finally {
      reply.raw.end();
    }
  });

  // Public dataset stats endpoint (no user data exposed)
  app.get('/api/meta/cities', async () => {
    const restaurants = await prisma.restaurant.findMany({
      select: { city: true, cuisine: true },
    });
    return {
      cities: [...new Set(restaurants.map((r) => r.city))].sort(),
      cuisines: [...new Set(restaurants.map((r) => r.cuisine))].sort(),
      allergens: ['peanut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish', 'tree_nut'],
      diets: ['veg', 'jain', 'eggetarian', 'nonveg'],
      totalRestaurants: restaurants.length,
    };
  });

  // --- MCP SERVER (M3) — Streamable HTTP at POST /mcp ---
  app.post('/mcp', async (request, reply) => {
    await handleMcpHttpRequest(request, reply);
  });

  // Suppress unused import warning
  void parseJsonArray;
}
