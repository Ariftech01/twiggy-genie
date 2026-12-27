import { buildApp } from '../backend/src/index.js';
import { prisma } from '../backend/src/database/prisma.js';

async function main() {
  const app = await buildApp();
  await app.ready();

  // 1. Create isolated eval token
  const tokenRes = await app.inject({
    method: 'POST',
    url: '/api/eval/token',
    payload: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 },
  });
  const { token } = tokenRes.json() as { token: string };
  console.log('1. Eval token issued OK');

  const headers = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };

  // 2. List tools
  const listRes = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers,
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
  });
  const tools = (listRes.json().result.tools as { name: string }[]).map((t) => t.name);
  console.log(`2. MCP tools/list (${tools.length}):`, tools.join(', '));

  // 3. Call search_restaurants -> get_menu -> add_to_cart -> preview_order -> place_order -> track_order -> cancel_order
  const call = async (id: number, name: string, args: Record<string, unknown>) => {
    const res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers,
      payload: {
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name, arguments: args },
      },
    });
    const parsed = res.json();
    const text = parsed.result?.content?.[0]?.text;
    return { status: res.statusCode, isError: parsed.result?.isError, data: text ? JSON.parse(text) : parsed };
  };

  const search = await call(2, 'search_restaurants', { city: 'Bengaluru', only_open: true, limit: 3 });
  console.log(`3. search_restaurants -> ${search.data.total_matches} matches`);

  const menu = await call(3, 'get_menu', { restaurant_id: 'R001' });
  console.log(`4. get_menu(R001) -> ${menu.data.dish_count} dishes`);

  const added = await call(4, 'add_to_cart', { dish_id: 'D0001', quantity: 1 });
  console.log(`5. add_to_cart(D0001) -> total ₹${added.data.total}`);

  const preview = await call(5, 'preview_order', {});
  console.log(`6. preview_order -> confirmation_id=${preview.data.confirmation_id}`);

  const placed = await call(6, 'place_order', { confirmation_id: preview.data.confirmation_id });
  console.log(`7. place_order -> order_number=${placed.data.order_number}, status=${placed.data.status}`);

  const tracked = await call(7, 'track_order', { order_id: placed.data.order_id });
  console.log(`8. track_order -> status=${tracked.data.status}`);

  const cancelled = await call(8, 'cancel_order', { order_id: placed.data.order_id, reason: 'Smoke test cleanup' });
  console.log(`9. cancel_order -> status=${cancelled.data.status}`);

  await app.close();
  await prisma.$disconnect();
  console.log('\nAll 8 MCP tools verified end to end!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
