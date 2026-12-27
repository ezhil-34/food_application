import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { allergenSchema, ALLERGENS } from '../src/lib/reference.js';
import { freshServices } from './helpers.js';

const entry = { tracked: true, names: ['mustard'], ingredients: [] };
const valid = (value: unknown) => allergenSchema.safeParse(value).success;

describe('reference data', () => {
  it('covers every allergen the dataset labels', async () => {
    const { catalogue, store } = await freshServices();
    for (const { id } of catalogue.listRestaurants()) {
      const eater = { diet: 'nonveg' as const, allergens: [], city: 'Bengaluru', lat: 0, lng: 0 };
      for (const dish of catalogue.menu(eater, id).dishes) {
        for (const allergen of dish.allergens) assert.ok(allergen in ALLERGENS, `${dish.id}: ${allergen}`);
      }
    }
    await store.close();
  });

  it('refuses an entry that would fail to match, or a group that points nowhere', () => {
    assert.ok(valid({ allergens: { mustard: entry }, groups: { spice: ['mustard'] } }));
    assert.ok(!valid({ allergens: { mustard: entry }, groups: { spice: ['mustrad'] } }));
    assert.ok(!valid({ allergens: { mustard: { ...entry, names: ['Mustard Seed'] } }, groups: {} }));
    assert.ok(!valid({ allergens: { mustard: { names: ['mustard'], ingredients: [] } }, groups: {} }));
  });
});
