import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { Genie } from '../src/agent/genie.js';
import type { Services } from '../src/services/index.js';

type Step = { text?: string; calls?: Array<[string, object]>; status?: number; extra?: object; hang?: boolean };
interface Seen {
  messages: Array<{ role: string; content: string | null; tool_calls?: any[] }>;
  tools: Array<{ function: { name: string } }>;
}

/** A model that says exactly what each test scripts, over the real wire format. */
let script: Step[] = [];
let seen: Seen[] = [];
const stub = http.createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  seen.push(JSON.parse(body) as Seen);
  const step = script.shift() ?? { text: 'Done.' };
  if (step.status) return void res.writeHead(step.status).end('{}');
  if (step.hang) return;
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const send = (delta: object) => res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
  for (const piece of step.text?.match(/.{1,7}/gs) ?? []) send({ content: piece });
  step.calls?.forEach(([name, args], index) => {
    const json = JSON.stringify(args);
    send({
      tool_calls: [{ index, id: `c${index}`, type: 'function', function: { name, arguments: '' }, ...step.extra }],
    });
    for (const piece of json.match(/.{1,9}/gs) ?? []) send({ tool_calls: [{ index, function: { arguments: piece } }] });
  });
  res.end(
    `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 10 } })}\n\ndata: [DONE]\n\n`,
  );
});

let services: Services;
let genie: Genie;
let makeUser: typeof import('./helpers.js').makeUser;

before(async () => {
  await new Promise<void>((resolve) => stub.listen(0, resolve));
  Object.assign(process.env, {
    LLM_BASE_URL: `http://127.0.0.1:${(stub.address() as AddressInfo).port}/v1`,
    LLM_API_KEY: 'test',
    LLM_MODEL: 'scripted',
    LLM_TIMEOUT_MS: '1000',
    LLM_INPUT_PRICE_PER_M: '1',
    LLM_OUTPUT_PRICE_PER_M: '2',
  });
  const helpers = await import('./helpers.js');
  makeUser = helpers.makeUser;
  services = await helpers.freshServices();
  genie = new (await import('../src/agent/genie.js')).Genie(services);
});
after(() => {
  stub.closeAllConnections();
  stub.close();
});
beforeEach(() => {
  script = [];
  seen = [];
});

const collect = () => {
  const events: Array<[string, any]> = [];
  return { events, emit: (event: string, data: unknown) => void events.push([event, data]) };
};

describe('Genie with a language model', () => {
  it('runs tool calls, streams the answer and reports usage', async () => {
    const user = await makeUser(services);
    script = [
      { calls: [['search_restaurants', { query: 'masala dosa' }]] },
      { calls: [['add_to_cart', { dish_id: 'D0001', quantity: 2 }]] },
      { calls: [['preview_order', {}]] },
      { text: 'Two dosas, shall I place it?' },
    ];
    const { events, emit } = collect();
    const turn = await genie.chat(user, 'two dosas', emit);
    assert.equal(turn.engine, 'llm');
    assert.equal(turn.reply, 'Two dosas, shall I place it?');
    assert.equal(turn.kind, 'preview');
    assert.ok(events.filter(([event]) => event === 'token').length > 1);
    assert.deepEqual(turn.usage, { input_tokens: 400, output_tokens: 40 });
    assert.equal(turn.cost_usd, (400 * 1 + 40 * 2) / 1e6);
    assert.equal((await genie.chat(user, 'yes')).order?.status, 'PLACED');
    assert.equal(seen.length, 4, 'a yes never reaches the model');
  });

  it('never shows the model place_order, and refuses if it is called anyway', async () => {
    const user = await makeUser(services);
    await services.carts.add(user, 'D0001');
    const { confirmation_id } = await services.orders.preview(user);
    script = [
      { calls: [['place_order', { confirmation_id, confirm_high_value: true }]] },
      { text: 'I cannot place it.' },
    ];
    await genie.chat(user, 'order a dosa now');
    assert.ok(!seen[0]!.tools.some(({ function: { name } }) => name === 'place_order'));
    assert.match(seen[1]!.messages.at(-1)!.content!, /Only the app can place an order/);
    assert.equal((await services.orders.list(user)).length, 0);
  });

  it('holds the guardrails when the model tries an unsafe dish', async () => {
    const user = await makeUser(services, { diet: 'veg', allergens: ['tree_nut'] });
    script = [
      {
        calls: [
          ['add_to_cart', { dish_id: 'D0002' }],
          ['add_to_cart', { dish_id: 'D0003' }],
        ],
      },
      { text: 'Neither is safe for you.' },
    ];
    await genie.chat(user, 'add the nutty chicken one');
    const results = seen[1]!.messages
      .filter(({ role }) => role === 'tool')
      .map(({ content }) => JSON.parse(content!).code);
    assert.deepEqual(results, ['DIET_VIOLATION', 'ALLERGEN_VIOLATION']);
    assert.equal((await services.carts.view(user)).item_count, 0);
  });

  it('previews in code when the model edits the cart and forgets to', async () => {
    const user = await makeUser(services);
    script = [{ calls: [['add_to_cart', { dish_id: 'D0001' }]] }, { text: 'Added a dosa.' }];
    const turn = await genie.chat(user, 'a dosa');
    assert.equal(turn.kind, 'preview');
    assert.ok(turn.preview?.confirmation_id);
  });

  it('lets the model ask one question and stop', async () => {
    script = [{ calls: [['ask_user', { question: 'Sweet or savoury?' }]] }];
    const turn = await genie.chat(await makeUser(services), 'something');
    assert.deepEqual([turn.kind, turn.reply, seen.length], ['question', 'Sweet or savoury?', 1]);
  });

  for (const ending of ['instead?', 'instead.'])
    it(`knows what a yes means when the model offers a dish in words, "${ending}"`, async () => {
      const user = await makeUser(services, { allergens: ['egg'], city: 'Bengaluru' });
      const found = services.catalogue.search(user, { query: 'schezwan fried rice', limit: 1 });
      const dish = found.restaurants[0]!.top_dishes[0]!;
      script = [
        { calls: [['search_restaurants', { query: 'schezwan fried rice' }]] },
        { text: `Egg fried rice has egg. We could try ${dish.name} from ${dish.restaurant_name} ${ending}` },
      ];
      const offer = await genie.chat(user, '2 egg fried rice');
      assert.deepEqual(
        offer.options.map(({ dish_id }) => dish_id),
        [dish.id],
      );
      assert.equal((await services.carts.view(user)).item_count, 0);
      const { kind, preview } = await genie.chat(user, 'yes');
      assert.equal(kind, 'preview');
      assert.deepEqual(
        preview?.cart.items.map(({ dish_id, quantity }) => [dish_id, quantity]),
        [[dish.id, 2]],
      );
    });

  it('applies "no peanuts" from an earlier message to the tools the model uses', async () => {
    const user = await makeUser(services, { diet: 'veg' });
    const dabeli = services.catalogue.search(user, { query: 'dabeli' }).restaurants[0]!.top_dishes[0]!;
    script = [{ text: 'Noted.' }, { calls: [['add_to_cart', { dish_id: dabeli.id }]] }, { text: 'That has peanut.' }];
    await genie.chat(user, 'something spicy, no peanuts');
    await genie.chat(user, 'get me the dabeli');
    assert.equal(JSON.parse(seen.at(-1)!.messages.at(-1)!.content!).code, 'ALLERGEN_VIOLATION');
    assert.equal((await services.carts.view(user)).item_count, 0);
  });

  it('sends provider-specific fields back untouched', async () => {
    const extra = { extra_content: { google: { thought_signature: 'abc' } } };
    script = [{ calls: [['view_cart', {}]], extra }, { text: 'Your cart is empty.' }];
    await genie.chat(await makeUser(services), 'what is in there');
    assert.deepEqual(seen[1]!.messages.at(-2)!.tool_calls![0].extra_content, extra.extra_content);
  });

  it('retries once on a busy provider', async () => {
    script = [{ status: 429 }, { text: 'Hello.' }];
    const turn = await genie.chat(await makeUser(services), 'tell me about dosas');
    assert.deepEqual([turn.engine, turn.reply], ['llm', 'Hello.']);
  });

  for (const [name, broken] of [
    ['is down', { status: 401 }],
    ['hangs', { hang: true }],
    ['says nothing', { text: ' ' }],
  ] as Array<[string, Step]>) {
    it(`falls back to the planner when the model ${name}`, async () => {
      script = [broken, broken];
      const turn = await genie.chat(await makeUser(services), 'masala dosa');
      assert.equal(turn.engine, 'planner');
      assert.equal(turn.kind, 'preview');
    });
  }

  it('does not add a dish twice when the model fails halfway', async () => {
    const user = await makeUser(services);
    script = [{ calls: [['add_to_cart', { dish_id: 'D0001' }]] }, { status: 400 }];
    const turn = await genie.chat(user, 'masala dosa');
    assert.equal(turn.engine, 'planner');
    assert.deepEqual(
      turn.preview?.cart.items.map(({ dish_id, quantity }) => [dish_id, quantity]),
      [['D0001', 1]],
    );
  });

  it('gives up on a model that loops', async () => {
    script = Array.from({ length: 12 }, () => ({ calls: [['view_cart', {}]] as Array<[string, object]> }));
    const turn = await genie.chat(await makeUser(services), 'masala dosa');
    assert.equal(turn.engine, 'planner');
    assert.equal(seen.length, 8);
  });
});
