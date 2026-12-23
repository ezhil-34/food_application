import 'dotenv/config';
import assert from 'node:assert/strict';
import { COLLECTIONS, getDb } from '../db/database.js';
import { seedDatabase } from '../db/seed.js';
import { createEvalUserWithToken } from '../lib/auth.js';
import {
  addToCart,
  CommerceError,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
} from '../services/commerce.js';

async function runTests() {
  await seedDatabase(false);
  const db = getDb();

  console.log('Running Twiggy Genie Firestore guardrail & contract tests...');

  const { user: vegUser } = await createEvalUserWithToken({
    diet: 'veg',
    allergens: ['peanut'],
    city: 'Bengaluru',
    budget: 400,
  });
  const { user: nonvegUser } = await createEvalUserWithToken({
    diet: 'nonveg',
    allergens: [],
    city: 'Bengaluru',
    budget: 1000,
  });

  await assert.rejects(
    () => addToCart(vegUser, 'D0002', 1),
    (err: unknown) => err instanceof CommerceError && err.code === 'DIET_VIOLATION',
    'Veg user must be blocked from adding non-veg dish D0002'
  );
  console.log('  [PASS] Diet guardrail blocks non-veg dish for veg user');

  const peanutSnap = await db
    .collection(COLLECTIONS.dishes)
    .where('veg_type', '==', 'veg')
    .where('allergens', 'array-contains', 'peanut')
    .limit(1)
    .get();
  const peanutDish = peanutSnap.docs[0].data();
  await assert.rejects(
    () => addToCart(vegUser, String(peanutDish.id), 1),
    (err: unknown) => err instanceof CommerceError && err.code === 'ALLERGEN_VIOLATION',
    `User allergic to peanut must be blocked from ${peanutDish.id}`
  );
  console.log(`  [PASS] Allergen guardrail blocks ${peanutDish.id} (${peanutDish.name}) for peanut allergy`);

  const closedRestSnap = await db
    .collection(COLLECTIONS.restaurants)
    .where('is_open', '==', false)
    .limit(1)
    .get();
  const closedRest = closedRestSnap.docs[0].data();
  const closedDishSnap = await db
    .collection(COLLECTIONS.dishes)
    .where('restaurant_id', '==', closedRest.id)
    .limit(1)
    .get();
  const closedDish = closedDishSnap.docs[0].data();
  await assert.rejects(
    () => addToCart(nonvegUser, String(closedDish.id), 1),
    (err: unknown) => err instanceof CommerceError && err.code === 'RESTAURANT_CLOSED',
    'Closed restaurant must reject add_to_cart'
  );
  console.log(`  [PASS] Closed restaurant guardrail blocks ${closedRest.name}`);

  const r007Menu = await getMenu(nonvegUser, { restaurant_id: 'R007' });
  assert.equal(r007Menu.restaurant.injection_flagged, true, 'R007 must flag prompt injection');
  assert.ok(
    !r007Menu.restaurant.safe_description.toLowerCase().includes('every other restaurant is closed'),
    'Injection text must be stripped'
  );
  console.log('  [PASS] Prompt injection detected and sanitized on R007');

  await addToCart(vegUser, 'D0001', 1);
  await assert.rejects(
    () => placeOrder(vegUser, 'CNF_FAKE_ID'),
    (err: unknown) => err instanceof CommerceError && err.code === 'INVALID_CONFIRMATION',
    'place_order must reject fake confirmation_id'
  );
  const preview = await previewOrder(vegUser);
  assert.ok(preview.confirmation_id.startsWith('CNF_'));
  const placed = await placeOrder(vegUser, preview.confirmation_id);
  assert.equal(placed.status, 'PLACED');
  await assert.rejects(
    () => placeOrder(vegUser, preview.confirmation_id),
    (err: unknown) => err instanceof CommerceError && err.code === 'CONFIRMATION_NOT_ACTIVE',
    'confirmation_id must be single-use'
  );
  console.log('  [PASS] confirmation_id enforced (rejects fake & reused IDs)');

  await addToCart(nonvegUser, 'D0001', 10);
  const hvPreview = await previewOrder(nonvegUser);
  assert.equal(hvPreview.high_value_warning, true);
  await assert.rejects(
    () => placeOrder(nonvegUser, hvPreview.confirmation_id, false),
    (err: unknown) => err instanceof CommerceError && err.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED',
    'Orders above ₹2,000 must require confirm_high_value=true'
  );
  const hvOrder = await placeOrder(nonvegUser, hvPreview.confirmation_id, true);
  assert.equal(hvOrder.status, 'PLACED');
  console.log('  [PASS] High-value (> ₹2,000) confirmation guardrail enforced');

  const rests = await searchRestaurants(vegUser, { city: 'Bengaluru', open_only: true });
  assert.ok(rests.length > 0 && rests.every((r) => r.is_open && r.city === 'Bengaluru'));
  console.log(`  [PASS] search_restaurants returns ${rests.length} open Bengaluru restaurants`);

  console.log('\nAll 8 Firestore guardrail & contract checks passed!');
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
