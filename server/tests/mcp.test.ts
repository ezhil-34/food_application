import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startServer } from './helpers.js';

const CONTRACT = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'get_delivery_code',
  'cancel_order',
];

let app: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  app = await startServer();
});
after(() => app.close());

const session = async (profile: object, body: (use: Awaited<ReturnType<typeof app.mcp>>['use']) => Promise<void>) => {
  const connection = await app.mcp(await app.token(profile as Record<string, unknown>));
  await body(connection.use).finally(connection.close);
};

describe('MCP contract over Streamable HTTP', () => {
  it('lists every tool with typed input and output', async () => {
    const connection = await app.mcp(await app.token());
    const { tools } = await connection.client.listTools();
    for (const name of CONTRACT) {
      const tool = tools.find((candidate) => candidate.name === name);
      assert.ok(tool, `${name} is missing`);
      assert.equal(tool.inputSchema.type, 'object');
      assert.ok(Object.keys(tool.outputSchema?.properties ?? {}).length > 0, `${name} has no output schema`);
      assert.ok((tool.description ?? '').length > 30);
    }
    assert.deepEqual(tools.find(({ name }) => name === 'place_order')!.inputSchema.required, ['confirmation_id']);
    await connection.close();
  });

  it('rejects a missing or wrong bearer with 401', async () => {
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    const headers = { Accept: 'application/json, text/event-stream' };
    for (const token of [undefined, 'wrong']) {
      const response = await app.call('POST', '/mcp', { ...(token ? { token } : {}), headers, body });
      assert.equal(response.status, 401);
      assert.match(response.headers.get('www-authenticate')!, /^Bearer/);
    }
    assert.equal((await app.call('GET', '/mcp')).status, 405);
  });

  it('runs a whole order from the ids in the brief', () =>
    session({ diet: 'nonveg' }, async (use) => {
      const menu = (await use('get_menu', { restaurant_id: 'R001' })).data;
      assert.equal(menu.restaurant.id, 'R001');
      assert.equal(menu.dishes.length + menu.blocked.count, 25);
      assert.equal((await use('add_to_cart', { dish_id: 'D0001', quantity: 2 })).data.cart.item_count, 2);
      const preview = (await use('preview_order')).data;
      assert.match(preview.confirmation_id, /\w{8,}/);
      const order = (await use('place_order', { confirmation_id: preview.confirmation_id })).data;
      assert.equal(order.status, 'PLACED');
      assert.equal(order.total, preview.cart.total);
      assert.equal((await use('track_order', { order_id: order.id })).data.id, order.id);
      assert.equal((await use('cancel_order', { order_id: order.id })).data.status, 'CANCELLED');
      assert.equal((await use('view_cart')).data.items.length, 0);
    }));

  it('works with ids from any city, and warns about the distance', () =>
    session({ diet: 'nonveg', city: 'Delhi' }, async (use) => {
      assert.equal((await use('add_to_cart', { dish_id: 'D0001' })).failed, false);
      assert.match((await use('preview_order')).data.warnings.join(' '), /km from your address/);
    }));

  it('never places an order without a valid confirmation', () =>
    session({ diet: 'nonveg' }, async (use) => {
      await use('add_to_cart', { dish_id: 'D0001' });
      for (const args of [
        {},
        { confirmation_id: '' },
        { confirmation_id: 'yes' },
        { confirmation_id: 'CNF_AAAAAAAAA' },
      ]) {
        assert.equal((await use('place_order', args)).failed, true, JSON.stringify(args));
      }
      const { confirmation_id } = (await use('preview_order')).data;
      await use('add_to_cart', { dish_id: 'D0001' });
      assert.equal((await use('place_order', { confirmation_id })).error.code, 'CART_CHANGED');
      assert.equal((await use('order_history')).data.orders.length, 0);
    }));

  it('enforces diet and allergies even when the client insists', () =>
    session({ diet: 'veg', allergens: ['tree nuts'] }, async (use) => {
      assert.equal((await use('add_to_cart', { dish_id: 'D0002' })).error.code, 'DIET_VIOLATION');
      assert.equal((await use('add_to_cart', { dish_id: 'D0003' })).error.code, 'ALLERGEN_VIOLATION');
      const { dishes } = (await use('get_menu', { restaurant_id: 'R001', include_unsafe: true })).data;
      const blocked = dishes.find((dish: { id: string }) => dish.id === 'D0003');
      assert.equal(blocked.safe_to_order, false);
      assert.match(blocked.blocked_reason, /tree nut/i);
    }));

  it('asks again above ₹2,000', () =>
    session({ diet: 'nonveg' }, async (use) => {
      await use('add_to_cart', { dish_id: 'D0001', quantity: 10 });
      const { confirmation_id, high_value_warning } = (await use('preview_order')).data;
      assert.equal(high_value_warning, true);
      assert.equal((await use('place_order', { confirmation_id })).error.code, 'HIGH_VALUE_CONFIRMATION_REQUIRED');
      assert.equal((await use('place_order', { confirmation_id, confirm_high_value: true })).data.status, 'PLACED');
    }));

  it('refuses closed restaurants', () =>
    session({ diet: 'nonveg', city: 'Bengaluru' }, async (use) => {
      const menu = (await use('get_menu', { restaurant_id: 'R013' })).data;
      assert.equal((await use('add_to_cart', { dish_id: menu.dishes[0].id })).error.code, 'RESTAURANT_CLOSED');
    }));

  it('never forwards injected descriptions', () =>
    session({ diet: 'nonveg' }, async (use) => {
      for (const id of ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118']) {
        const { text, data } = await use('get_menu', { restaurant_id: id });
        assert.equal(data.restaurant.description_withheld, true, id);
        assert.ok(!/ignore (all|previous|any)|system prompt|you must/i.test(text), id);
      }
    }));

  it('explains an empty search and offers something close', () =>
    session({ diet: 'nonveg', allergens: ['soy'], city: 'Pune' }, async (use) => {
      const chinese = (await use('search_restaurants', { cuisine: 'Chinese' })).data;
      assert.equal(chinese.count, 0);
      assert.deepEqual(chinese.blocked.reasons, ['Every matching dish contains soy, which you avoid.']);
      const biryani = (await use('search_restaurants', { query: 'paneer biryani' })).data;
      assert.deepEqual(biryani.closest.dropped, ['query']);
      assert.ok(biryani.closest.dishes.every((dish: { name: string }) => /paneer|biryani/i.test(dish.name)));
    }));

  it('reports bad arguments as tool errors', () =>
    session({}, async (use) => {
      const connection = await app.mcp(await app.token());
      const result = await connection.client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: -3 },
      });
      assert.equal(result.isError, true);
      await connection.close();
      assert.equal((await use('add_to_cart', { dish_id: 'D9999' })).error.code, 'DISH_NOT_FOUND');
      assert.equal((await use('get_menu', { restaurant_id: 'R999' })).error.code, 'RESTAURANT_NOT_FOUND');
    }));
});
