import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { distanceKm, etaMinutes } from '../src/lib/geo.js';
import { billFor } from '../src/lib/pricing.js';
import { LifecycleSimulator } from '../src/services/lifecycle.js';
import type { Services } from '../src/services/index.js';
import type { User } from '../src/types.js';
import { failsWith, freshServices, makeUser } from './helpers.js';

let services: Services;
before(async () => {
  services = await freshServices();
});

const allDishes = (user: User, filters: object) =>
  services.catalogue
    .search(user, { limit: 50, dishes_per_restaurant: 10, ...filters })
    .restaurants.flatMap((r) => r.top_dishes);

describe('search', () => {
  it('loads the whole dataset and keeps its ids', () => {
    assert.deepEqual(services.catalogue.size, { restaurants: 120, dishes: 3000 });
    assert.equal(services.catalogue.dish('d0001').restaurant_id, 'R001');
  });

  it('applies every filter to the dishes it returns', async () => {
    const user = await makeUser(services, { diet: 'veg', allergens: ['peanut'], city: 'Hyderabad' });
    const cases: Array<[object, (d: ReturnType<typeof allDishes>[number]) => boolean]> = [
      [{ max_price: 200 }, (d) => d.price <= 200],
      [{ max_total: 300 }, (d) => billFor(d.price).total <= 300],
      [{ max_total: 700, quantity: 3 }, (d) => billFor(d.price * 3).total <= 700],
      [{ max_eta_minutes: 30 }, (d) => d.eta_minutes <= 30],
      [{ min_spice: 4 }, (d) => d.spice_level >= 4],
      [{ max_spice: 0 }, (d) => d.spice_level === 0],
      [{ jain_only: true }, (d) => d.jain_friendly],
      [{ exclude_allergens: ['milk'] }, (d) => !d.allergens.includes('dairy')],
      [{ query: 'paneer biryani' }, (d) => /Paneer Biryani/.test(d.name)],
    ];
    for (const [filters, holds] of cases) {
      const found = allDishes(user, filters);
      assert.ok(found.length > 0, `no results for ${JSON.stringify(filters)}`);
      assert.ok(found.every(holds), JSON.stringify(filters));
      assert.ok(found.every((d) => d.safe_to_order && d.veg_type === 'veg' && !d.allergens.includes('peanut')));
    }
  });

  it('reads diets and allergies in a search as rules, not dish names', async () => {
    const user = await makeUser(services, { diet: 'nonveg', city: 'Delhi' });
    const cases: Array<[object, (d: ReturnType<typeof allDishes>[number]) => boolean]> = [
      [{ query: 'jain food' }, (d) => d.jain_friendly && d.veg_type === 'veg'],
      [{ cuisine: 'Jain' }, (d) => d.jain_friendly && d.veg_type === 'veg'],
      [{ query: 'Jain, gluten free' }, (d) => d.jain_friendly && !d.allergens.includes('gluten')],
      [{ query: 'dairy-free vegetarian meal' }, (d) => d.veg_type === 'veg' && !d.allergens.includes('dairy')],
      [{ query: 'gluten free veg food' }, (d) => d.veg_type === 'veg' && !d.allergens.includes('gluten')],
      [{ query: 'jain rice' }, (d) => d.jain_friendly && /rice/i.test(d.name)],
      [{ query: 'noodles without soy' }, (d) => !d.allergens.includes('soy')],
    ];
    for (const [filters, holds] of cases) {
      const { restaurants, closest } = services.catalogue.search(user, filters);
      const found = [...restaurants.flatMap((r) => r.top_dishes), ...(closest?.dishes ?? [])];
      assert.ok(found.length > 0, `no results for ${JSON.stringify(filters)}`);
      assert.ok(found.every(holds), JSON.stringify(filters));
    }
    // No kitchen makes a Jain biryani, so what is offered instead must still be Jain.
    const biryani = services.catalogue.search(user, { query: 'jain biryani' });
    assert.equal(biryani.restaurants.length, 0);
    assert.ok(biryani.closest!.dishes.every((d) => d.jain_friendly));
    assert.ok(services.catalogue.search(user, { query: 'jain food' }).restaurants.length > 0);
    assert.ok(services.catalogue.menu(user, 'R003', { query: 'gluten free' }).dishes.length > 0);
  });

  it('filters restaurants by city, cuisine, rating and opening', async () => {
    const user = await makeUser(services);
    const { restaurants } = services.catalogue.search(user, {
      city: 'bombay',
      cuisine: 'seafood',
      min_rating: 4,
      limit: 50,
    });
    assert.ok(restaurants.length > 0);
    assert.ok(restaurants.every((r) => r.city === 'Mumbai' && r.cuisine === 'Seafood' && r.rating >= 4 && r.is_open));
    const closed = services.catalogue
      .search(user, { open_only: false, limit: 50 })
      .restaurants.filter((r) => !r.is_open);
    assert.deepEqual(closed.map((r) => r.id).sort(), ['R013', 'R091']);
  });

  it('counts what it withheld and says why', async () => {
    const user = await makeUser(services, { allergens: ['soy'] });
    const { restaurants, blocked } = services.catalogue.search(user, { cuisine: 'Chinese' });
    assert.equal(restaurants.length, 0);
    assert.ok(blocked.count > 0);
    assert.match(blocked.reasons[0]!, /contains soy/);
  });

  it('computes ETA as prep plus distance-based travel', async () => {
    const user = await makeUser(services);
    const dish = services.catalogue.dish('D0001');
    const km = distanceKm(user, services.catalogue.restaurant('R001'));
    assert.equal(services.catalogue.dishView(dish, user).eta_minutes, etaMinutes(dish.prep_minutes, km));
    assert.equal(etaMinutes(10, 4), 10 + 4 + 10);
  });

  it('rejects a city it does not serve', async () => {
    const user = await makeUser(services);
    assert.throws(() => services.catalogue.search(user, { city: 'Atlantis' }), failsWith('UNKNOWN_CITY'));
  });
});

describe('cart', () => {
  it('blocks diet, allergen and closed-restaurant dishes', async () => {
    const veg = await makeUser(services, { diet: 'veg', allergens: ['tree_nut'] });
    await assert.rejects(services.carts.add(veg, 'D0002'), failsWith('DIET_VIOLATION'));
    await assert.rejects(services.carts.add(veg, 'D0003'), failsWith('ALLERGEN_VIOLATION'));
    const anyone = await makeUser(services);
    const closed = services.catalogue.menu(anyone, 'R013').dishes[0]!;
    await assert.rejects(services.carts.add(anyone, closed.id), failsWith('RESTAURANT_CLOSED'));
    assert.equal((await services.carts.view(anyone)).item_count, 0);
  });

  it('holds one restaurant unless told to switch', async () => {
    const user = await makeUser(services);
    await services.carts.add(user, 'D0001', 2);
    const other = services.catalogue.search(user, { cuisine: 'Desserts' }).restaurants[0]!.top_dishes[0]!;
    await assert.rejects(services.carts.add(user, other.id), failsWith('DIFFERENT_RESTAURANT'));
    const { cart } = await services.carts.add(user, other.id, 1, { replace_restaurant: true });
    assert.deepEqual(
      cart.items.map((i) => i.dish_id),
      [other.id],
    );
  });

  it('caps the total quantity, not just each request', async () => {
    const user = await makeUser(services);
    await services.carts.add(user, 'D0001', 50);
    await assert.rejects(services.carts.add(user, 'D0001', 1), failsWith('INVALID_QUANTITY'));
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      await assert.rejects(services.carts.add(user, 'D0001', bad), failsWith('INVALID_QUANTITY'));
    }
  });

  it('loses no update when edits race', async () => {
    const user = await makeUser(services);
    await Promise.all(Array.from({ length: 6 }, () => services.carts.add(user, 'D0001', 1)));
    assert.equal((await services.carts.view(user)).item_count, 6);
  });

  it('adds up the bill', async () => {
    const user = await makeUser(services);
    const { cart } = await services.carts.add(user, 'D0001', 2);
    assert.equal(cart.subtotal, 686);
    assert.equal(cart.taxes, 34);
    assert.equal(cart.total, 686 + 34 + 29);
  });
});

describe('placing orders', () => {
  const previewed = async (quantity = 1, profile = {}) => {
    const user = await makeUser(services, profile);
    await services.carts.add(user, 'D0001', quantity);
    return { user, preview: await services.orders.preview(user) };
  };

  it('places once per confirmation, even when requests race', async () => {
    const { user, preview } = await previewed();
    const attempts = await Promise.allSettled(
      Array.from({ length: 5 }, () => services.orders.place(user, preview.confirmation_id)),
    );
    assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1);
    assert.equal((await services.orders.list(user)).length, 1);
    assert.equal((await services.carts.view(user)).item_count, 0);
  });

  it('refuses a missing, invented, foreign or reused id', async () => {
    const { user, preview } = await previewed();
    const stranger = await makeUser(services);
    await assert.rejects(services.orders.place(user, ' '), failsWith('CONFIRMATION_REQUIRED'));
    await assert.rejects(services.orders.place(user, 'CNF_MADE_UP'), failsWith('INVALID_CONFIRMATION'));
    await assert.rejects(services.orders.place(stranger, preview.confirmation_id), failsWith('INVALID_CONFIRMATION'));
    await services.orders.place(user, preview.confirmation_id);
    await assert.rejects(services.orders.place(user, preview.confirmation_id), failsWith('CONFIRMATION_USED'));
  });

  it('refuses an expired id', async (t) => {
    const { user, preview } = await previewed();
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 5 * 60 * 1000 + 1 });
    await assert.rejects(services.orders.place(user, preview.confirmation_id), failsWith('CONFIRMATION_EXPIRED'));
  });

  it('refuses when the cart, the newer preview or the address moved on', async () => {
    const changed = await previewed();
    await services.carts.add(changed.user, 'D0001');
    await assert.rejects(
      services.orders.place(changed.user, changed.preview.confirmation_id),
      failsWith('CART_CHANGED'),
    );

    const twice = await previewed();
    await services.orders.preview(twice.user);
    await assert.rejects(services.orders.place(twice.user, twice.preview.confirmation_id), failsWith('CART_CHANGED'));

    const moved = await previewed();
    const user = await services.accounts.updateProfile(moved.user, { address: '221B Baker Street' });
    await assert.rejects(services.orders.place(user, moved.preview.confirmation_id), failsWith('CART_CHANGED'));
  });

  it('rechecks allergies and opening hours at the last moment', async () => {
    const user = await makeUser(services);
    await services.carts.add(user, 'D0003');
    const preview = await services.orders.preview(user);
    const nowAllergic = await services.accounts.updateProfile(user, { allergens: ['cashew'] });
    await assert.rejects(services.orders.place(nowAllergic, preview.confirmation_id), failsWith('ALLERGEN_VIOLATION'));

    const late = await previewed();
    await services.catalogue.setOpen('R001', false);
    await assert.rejects(
      services.orders.place(late.user, late.preview.confirmation_id),
      failsWith('RESTAURANT_CLOSED'),
    );
    await services.catalogue.setOpen('R001', true);
  });

  it('needs a second yes strictly above the threshold', async () => {
    const { user, preview } = await previewed(10);
    assert.equal(preview.high_value_warning, true);
    await assert.rejects(
      services.orders.place(user, preview.confirmation_id),
      failsWith('HIGH_VALUE_CONFIRMATION_REQUIRED'),
    );
    assert.equal((await services.orders.place(user, preview.confirmation_id, true)).status, 'PLACED');
    assert.equal((await previewed(5)).preview.high_value_warning, false);
  });

  it('refuses a large order the first time even if the caller claims it asked twice', async () => {
    const { user, preview } = await previewed(10);
    const place = () => services.orders.place(user, preview.confirmation_id, true);
    await assert.rejects(place(), failsWith('HIGH_VALUE_CONFIRMATION_REQUIRED'));
    assert.equal((await place()).status, 'PLACED');
  });

  it('warns when the restaurant is in another city', async () => {
    const { preview } = await previewed(1, { city: 'Delhi' });
    assert.ok(preview.warnings.some((w) => /is in Bengaluru, \d+ km from your address/.test(w)));
  });

  it('warns when over budget or when an allergen is not tracked', async () => {
    const { preview } = await previewed(2, { budget: 300, allergens: ['mustard'] });
    assert.equal(preview.cart.over_budget, true);
    assert.ok(preview.warnings.some((w) => w.includes('mustard')));
  });
});

describe('order lifecycle', () => {
  const place = async () => {
    const user = await makeUser(services);
    await services.carts.add(user, 'D0001');
    return { user, order: await services.orders.place(user, (await services.orders.preview(user)).confirmation_id) };
  };

  it('walks the five stages in order and then stops', async () => {
    const simulator = new LifecycleSimulator(services.orders, services.bus, 1000);
    await simulator.start();
    const { user, order } = await place();
    for (let step = 1; step <= 6; step++) await simulator.tick(Date.now() + step * 60_000);
    simulator.stop();
    const done = await services.orders.track(user, order.id);
    assert.deepEqual(
      done.status_history.map((s) => s.status),
      ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'],
    );
  });

  it('does not advance early, and never revives a cancelled order', async () => {
    const simulator = new LifecycleSimulator(services.orders, services.bus, 60_000);
    await simulator.start();
    const { user, order } = await place();
    await simulator.tick();
    assert.equal((await services.orders.track(user, order.id)).status, 'PLACED');
    await services.orders.cancel(user, order.id);
    await simulator.tick(Date.now() + 10 * 60_000);
    simulator.stop();
    assert.equal((await services.orders.track(user, order.id)).status, 'CANCELLED');
  });

  it('allows cancelling only before the rider leaves, and only by the owner', async () => {
    const { user, order } = await place();
    const stranger = await makeUser(services);
    await assert.rejects(services.orders.cancel(stranger, order.id), failsWith('ORDER_NOT_FOUND'));
    await assert.rejects(services.orders.track(stranger, order.id), failsWith('ORDER_NOT_FOUND'));
    await assert.rejects(services.orders.transition(order.id, 'DELIVERED'), failsWith('INVALID_TRANSITION'));
    for (const status of ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'] as const)
      await services.orders.transition(order.id, status);
    await assert.rejects(services.orders.cancel(user, order.id), failsWith('CANNOT_CANCEL'));
  });

  it('tries again when the store fails during a step', async (t) => {
    const simulator = new LifecycleSimulator(services.orders, services.bus, 1000);
    await simulator.start();
    const { user, order } = await place();
    t.mock.method(console, 'error', () => {});
    const outage = t.mock.method(services.orders, 'transition', () => Promise.reject(new Error('store unavailable')));
    await simulator.tick(Date.now() + 60_000);
    outage.mock.restore();
    await simulator.tick(Date.now() + 120_000);
    simulator.stop();
    assert.equal((await services.orders.track(user, order.id)).status, 'ACCEPTED');
  });

  it('resumes active orders after a restart', async () => {
    const { user, order } = await place();
    const restarted = new LifecycleSimulator(services.orders, services.bus, 1000);
    await restarted.start();
    await restarted.tick(Date.now() + 60_000);
    restarted.stop();
    assert.equal((await services.orders.track(user, order.id)).status, 'ACCEPTED');
  });
});
