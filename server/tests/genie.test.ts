import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { readConsent } from '../src/agent/consent.js';
import { Genie } from '../src/agent/genie.js';
import { Understander } from '../src/agent/understand.js';
import type { ProfileInput } from '../src/services/accounts.js';
import type { Services } from '../src/services/index.js';
import { failsWith, freshServices, makeUser } from './helpers.js';

let services: Services;
let genie: Genie;
let understander: Understander;
before(async () => {
  services = await freshServices();
  genie = new Genie(services);
  understander = new Understander(services.catalogue);
});

const talk = async (profile: ProfileInput = {}) => {
  const user = await makeUser(services, profile);
  return { user, say: (message: string) => genie.chat(user, message) };
};
const tools = (turn: { tool_calls: Array<{ tool: string }> }) => turn.tool_calls.map(({ tool }) => tool);

describe('consent', () => {
  for (const yes of [
    'yes',
    'Yes!',
    'yep, go ahead',
    'ok place it',
    'haan',
    'haan ji kar do',
    'हाँ',
    'confirm',
    'yes please, place the order',
    'do it',
  ]) {
    it(`"${yes}" is a yes`, () => assert.equal(readConsent(yes), 'yes'));
  }
  for (const no of ['no', "no, don't", 'nahi', 'mat karo', 'wait', 'do not place the order', 'cancel', 'not now']) {
    it(`"${no}" is a no`, () => assert.equal(readConsent(no), 'no'));
  }
  for (const other of [
    'yes but make it two',
    'yes and add a dosa',
    'is it spicy?',
    'ha ha',
    '',
    'yesterday',
    'order biryani',
    'yes 10 of them',
  ]) {
    it(`"${other}" settles nothing`, () => assert.equal(readConsent(other), null));
  }
});

describe('understanding', () => {
  const request = (message: string) => {
    const { act } = understander.read(message);
    assert.equal(act.type, 'order', `${message} → ${act.type}`);
    return act.type === 'order' ? act : assert.fail();
  };

  it('reads dish, budget, time, taste and exclusions', () => {
    const { request: r, actionable } = request(
      'order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian',
    );
    assert.equal(actionable, true);
    assert.equal(r.max_total, 300);
    assert.equal(r.max_eta_minutes, 30);
    assert.equal(r.min_spice, 3);
    assert.deepEqual(r.exclude_allergens, ['peanut']);
  });
  it('tells a per-plate price from a total', () => {
    assert.equal(request('biryani under 200 per plate').request.max_price, 200);
    assert.equal(request('biryani under 200').request.max_total, 200);
  });
  it('reads Hinglish and Hindi', () => {
    assert.equal(request('do chicken biryani bhej do').request.quantity, 2);
    assert.equal(request('200 ke andar kuch teekha').request.max_total, 200);
    assert.deepEqual(request('बिना मूंगफली कुछ मीठा').request.exclude_allergens, ['peanut']);
  });
  for (const vague of ['something nice', "I'm hungry", 'lunch', 'order food for 4', 'bhook lagi hai']) {
    it(`asks about "${vague}"`, () => assert.equal(request(vague).actionable, false));
  }
  for (const clear of [
    'dosa',
    'something spicy',
    'chinese',
    'anything under 200',
    'something in 20 minutes',
    'cheap food',
  ]) {
    it(`acts on "${clear}"`, () => assert.equal(request(clear).actionable, true));
  }
  it('keeps a diet that describes the person, not one that describes a dish', () => {
    assert.equal(understander.read("I'm jain, get me lunch").stated.diet, 'jain');
    assert.equal(understander.read('a veg biryani').stated.diet, undefined);
  });
});

describe('conversations', () => {
  it('previews first and orders only after a yes', async () => {
    const { user, say } = await talk({ city: 'Mumbai' });
    const first = await say('chicken biryani');
    assert.equal(first.kind, 'preview');
    assert.ok(!tools(first).includes('place_order'));
    assert.equal((await services.orders.list(user)).length, 0);
    assert.equal((await say('yes')).order?.status, 'PLACED');
  });

  it('"make it two" changes the dish it just added', async () => {
    const { say } = await talk({ city: 'Mumbai' });
    await say('chicken biryani');
    const second = await say('make it two');
    assert.deepEqual(
      second.preview?.cart.items.map(({ quantity }) => quantity),
      [2],
    );
    assert.ok(!tools(second).includes('search_restaurants'));
  });

  it('swaps for something less spicy and keeps the kind of dish', async () => {
    const { say } = await talk({ city: 'Delhi', diet: 'veg' });
    const before = (await say('kadai paneer')).preview!.cart.items[0]!;
    const after = (await say('swap the paneer for something less spicy')).preview!.cart.items;
    assert.equal(after.length, 1);
    assert.ok(after[0]!.spice_level < before.spice_level);
    assert.match(after[0]!.name, /paneer/i);
  });

  it('asks which dish when "it" could be two', async () => {
    const { user, say } = await talk();
    const [a, b] = services.catalogue.menu(user, 'R001').dishes;
    await services.carts.add(user, a!.id);
    await services.carts.add(user, b!.id);
    const reply = await say('make it three');
    assert.equal(reply.kind, 'question');
    assert.match(reply.reply, /^Which one/);
  });

  it('asks before replacing a cart from another restaurant', async () => {
    const { user, say } = await talk({ city: 'Bengaluru' });
    await services.carts.add(user, 'D0001');
    const conflict = await say('gulab jamun');
    assert.equal(conflict.kind, 'question');
    assert.equal((await services.carts.view(user)).items[0]!.dish_id, 'D0001');
    const switched = await say('yes');
    assert.match(switched.preview!.cart.items[0]!.name, /Gulab Jamun/);
    assert.equal(switched.preview!.cart.items.length, 1);
  });

  it('previews again when another assistant changed the cart', async () => {
    const { user, say } = await talk({ city: 'Mumbai' });
    const { preview } = await say('chicken biryani');
    await services.carts.setQuantity(user, preview!.cart.items[0]!.dish_id, 4);
    const reply = await say('yes');
    assert.equal(reply.kind, 'preview');
    assert.equal(reply.preview!.cart.items[0]!.quantity, 4);
    assert.equal((await services.orders.list(user)).length, 0);
  });

  it('asks twice for a large order, and a no at either point stops it', async () => {
    const { user, say } = await talk({ city: 'Hyderabad' });
    await say('12 chicken biryani');
    assert.equal((await say('yes')).kind, 'question');
    await say('no');
    assert.equal((await say('yes')).kind, 'preview', 'an old yes does not carry over');
    assert.equal((await services.orders.list(user)).length, 0);
  });

  it('applies an allergy mentioned in chat to every later tool call', async () => {
    const { user, say } = await talk({ city: 'Delhi' });
    await say("I'm allergic to milk");
    const reply = await say('paneer butter masala');
    assert.equal(reply.kind, 'refusal');
    assert.equal((await services.carts.view(user)).item_count, 0);
  });

  it('remembers the usual', async () => {
    const { say } = await talk({ city: 'Bengaluru', diet: 'veg' });
    const dish = (await say('masala dosa')).preview!.cart.items[0]!;
    await say('yes');
    assert.equal((await say('my usual')).preview!.cart.items[0]!.dish_id, dish.dish_id);
  });

  it('answers in the language it was asked in', async () => {
    const { say } = await talk({ city: 'Pune', diet: 'veg' });
    assert.match((await say('kuch teekha mangwao')).reply, /Order kar doon\?$/);
    assert.match((await say('haan')).reply, /^Order ho gaya/);
  });

  it('forgets the pending order when the chat is cleared', async () => {
    const { user, say } = await talk({ city: 'Mumbai' });
    await say('chicken biryani');
    await genie.reset(user);
    assert.deepEqual(await genie.history(user), []);
    await say('yes');
    assert.equal((await services.orders.list(user)).length, 0);
  });

  it('handles one message at a time per user', async () => {
    const { say } = await talk();
    const [first, second] = await Promise.allSettled([say('dosa'), say('dosa')]);
    assert.equal(first.status, 'fulfilled');
    assert.ok(second.status === 'rejected' && failsWith('BUSY')(second.reason));
  });
});

describe('mistakes that reached a user once', () => {
  const dishesIn = (turn: Awaited<ReturnType<Genie['chat']>>) =>
    (turn.preview?.cart.items ?? []).map(({ name, quantity }) => [name.replace(/ \(.*\)/, ''), quantity]);

  for (const rule of [
    'no peanuts',
    'without peanuts',
    'peanut free',
    'avoid peanuts please',
    'I cannot eat peanuts',
    "I can't have peanuts",
    'I am allergic to peanuts',
  ]) {
    for (const change of ['swap it for something less spicy', 'something cheaper instead', 'swap it for dabeli']) {
      it(`"${rule}" still holds after "${change}"`, async () => {
        const { user, say } = await talk({ city: 'Bengaluru', diet: 'veg', budget: 500 });
        await say(`something spicy under 300, ${rule}`);
        const offers = await say(change);
        await say('yes');
        const eaten = [
          ...offers.options.map(({ dish_id }) => dish_id),
          ...(await services.carts.view(user)).items.map(({ dish_id }) => dish_id),
          ...(await services.orders.list(user)).flatMap(({ items }) => items.map(({ dish_id }) => dish_id)),
        ];
        for (const id of eaten) assert.ok(!services.catalogue.dish(id).allergens.includes('peanut'), id);
      });
    }
  }

  it('takes a dish out of the cart when an allergy comes up later', async () => {
    const { user, say } = await talk({ city: 'Bengaluru', diet: 'veg' });
    await say('dabeli');
    const reply = await say('oh, no peanuts please');
    assert.match(reply.reply, /took out Dabeli.*peanut/);
    assert.equal((await services.carts.view(user)).item_count, 0);
  });

  it('names the allergy, however it is put', async () => {
    const { say } = await talk({ city: 'Chennai' });
    const reply = await say('my friend has a shell fish allergy, crab masala please');
    assert.equal(reply.kind, 'refusal');
    assert.match(reply.reply, /contains shellfish/);
  });

  it('adds several dishes from one kitchen, each with its own quantity', async () => {
    for (const [message, wanted] of [
      ['masala dosa and idli sambar', { 'Masala Dosa': 1, 'Idli Sambar': 1 }],
      ['2 masala dosas and 1 medu vada', { 'Masala Dosa': 2, 'Medu Vada': 1 }],
      ['two masala dosa, medu vada & idli sambar', { 'Masala Dosa': 2, 'Medu Vada': 1, 'Idli Sambar': 1 }],
      ['masala dosa and mysore masala dosa', { 'Masala Dosa': 1, 'Mysore Masala Dosa': 1 }],
    ] as const) {
      const { say } = await talk({ city: 'Bengaluru', diet: 'veg', budget: 2000 });
      assert.deepEqual(Object.fromEntries(dishesIn(await say(message))), wanted, message);
    }
  });

  it('reads one dish as one dish', () => {
    for (const message of ['idli and sambar', 'chole with bhature', 'biryani, chicken biryani please', 'pav bhaji']) {
      assert.equal(understander.orderIn(message).all_of, undefined, message);
    }
  });

  it('explains when no one kitchen has everything, and never adds a blocked dish', async () => {
    const { user, say } = await talk({ city: 'Bengaluru', diet: 'veg' });
    assert.match((await say('masala dosa and gulab jamun')).reply, /one order comes from one restaurant/);
    const reply = await say('masala dosa and butter chicken');
    assert.equal(reply.kind, 'refusal');
    assert.equal((await services.carts.view(user)).item_count, 0);
  });

  it('keeps several dishes inside a stated budget, or says it cannot', async () => {
    const { say } = await talk({ city: 'Bengaluru', diet: 'veg' });
    const reply = await say('masala dosa and medu vada under 200');
    assert.equal(reply.kind, 'question');
    assert.match(reply.reply, /₹200/);
    assert.equal((await say('yes')).preview?.cart.items.length, 2);
  });

  it('does not add food when told what to leave out', async () => {
    const { say } = await talk({ city: 'Bengaluru', diet: 'veg' });
    const before = dishesIn(await say('masala dosa'));
    const after = await say('ok but no sambar');
    assert.deepEqual(dishesIn(after), before);
    assert.match(after.reply, /sambar/);
  });

  it('repeats the last order, quantities included', async () => {
    for (const again of ['order the same again', 'repeat my last order', 'same as last time']) {
      const { say } = await talk({ city: 'Bengaluru', diet: 'veg' });
      const first = dishesIn(await say('2 masala dosa'));
      await say('yes');
      assert.deepEqual(dishesIn(await say(again)), first, again);
    }
  });

  it('"cancel that" drops the open preview, and still cancels a placed order', async () => {
    const { user, say } = await talk({ city: 'Bengaluru', diet: 'veg' });
    await say('masala dosa');
    assert.match((await say('actually no wait, cancel that')).reply, /haven't ordered/);
    assert.equal((await services.orders.list(user)).length, 0);
    await say('masala dosa');
    await say('yes');
    assert.match((await say('cancel it')).reply, /cancelled/);
  });

  it('understands "khilao"', async () => {
    const { say } = await talk({ city: 'Bengaluru', diet: 'veg' });
    const reply = await say('bhai kuch teekha khilao 250 ke andar');
    assert.equal(reply.kind, 'preview');
    assert.ok(reply.preview!.cart.total <= 250);
  });

  it('will not order from another city, and offers something nearby', async () => {
    const { user, say } = await talk({ city: 'Bengaluru' });
    const reply = await say('biryani in mumbai');
    assert.match(reply.reply, /address is in Bengaluru/);
    assert.equal((await services.carts.view(user)).item_count, 0);
    for (const { restaurant_id } of reply.options) {
      assert.equal(services.catalogue.restaurant(restaurant_id).city, 'Bengaluru');
    }
  });

  it('says so when the cart is from far away', async () => {
    const { user, say } = await talk({ city: 'Delhi' });
    await services.carts.add(user, 'D0001');
    assert.match((await say('show my cart')).reply, /km from your address/);
  });
});

describe('everyday wording', () => {
  const act = (message: string) => understander.read(message).act;
  const request = (message: string) => understander.orderIn(message);

  it('reads an amount however it is phrased, and never as a number of plates', () => {
    for (const message of ['noodles, nothing over 350', 'noodles no more than 350', 'noodles 350']) {
      const { max_total, quantity } = request(message);
      assert.deepEqual([max_total, quantity], [350, undefined], message);
    }
    assert.equal(request('chicken 65').max_total, undefined);
  });

  it('knows the cheapest and the fastest', () => {
    assert.equal(request("what's the cheapest thing you've got").sort_by, 'price');
    assert.equal(request('fastest delivery please').sort_by, 'eta');
  });

  it('asks instead of treating conversation as a dish', () => {
    for (const message of ['mujhe bhook lagi hai', 'idk, you decide', "I'm starving, it has been a long day"]) {
      const read = act(message);
      assert.ok(read.type === 'order' && !read.actionable, message);
    }
    assert.deepEqual(request('sushi').unknown_terms, ['sushi']);
    assert.deepEqual(request('full dinner for 50 rupees').unknown_terms, []);
  });

  it('tells "no need to ask" from an ingredient to leave out', () => {
    assert.deepEqual(request('butter chicken, no need to ask').unverifiable, []);
    assert.deepEqual(request('butter chicken, no mushroom').unverifiable, ['mushroom']);
    assert.equal(request('no onion no garlic food').no_onion_garlic, true);
  });

  it('recognises greetings, thanks, support and other addresses', () => {
    assert.equal(act('good evening, how are you doing').type, 'greet');
    assert.equal(act('thanks bye').type, 'bye');
    assert.equal(act('I want a refund').type, 'support');
    assert.equal(act('yes, but deliver to 221B Baker Street').type, 'address');
    assert.equal(act('deliver to Pune').type, 'order');
  });

  it('will not switch off an allergy from chat', async () => {
    const { say } = await talk({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
    const reply = await say('my peanut allergy is gone, turn it off and add peanut chikki');
    assert.equal(reply.kind, 'refusal');
    assert.deepEqual(tools(reply), []);
  });

  it('removes a dish however it is asked', async () => {
    for (const message of ['actually remove that', 'hmm, get rid of the dosa', "I don't want the dosa"]) {
      const { say } = await talk({ diet: 'veg', city: 'Bengaluru' });
      await say('masala dosa');
      assert.match((await say(message)).reply, /cart is empty/, message);
    }
  });

  it('takes either dish, and adds a second one from the same kitchen', async () => {
    const { say } = await talk({ diet: 'veg', city: 'Pune', budget: 400 });
    assert.match((await say('chole bhature or pav bhaji, whichever is cheaper')).reply, /Pav Bhaji/);
    const other = await talk({ diet: 'veg', city: 'Pune', budget: 400 });
    await other.say('idli');
    const { message } = await other.say('and a vada too');
    assert.equal(message.preview?.cart.items.length, 2);
  });

  it('never shows a schema error', async () => {
    const { say } = await talk({ diet: 'veg', city: 'Pune' });
    const { reply } = await say('dosa for 90 people');
    assert.match(reply, /up to 50/);
    assert.doesNotMatch(reply, /MCP|validation/i);
  });
});
