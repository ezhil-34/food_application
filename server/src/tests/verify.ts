import assert from 'node:assert/strict';
import { getDb } from '../db/database.js';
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

function runTests() {
  seedDatabase(false);
  const db = getDb();

  console.log('Running Twiggy Genie guardrail & contract tests...');

  // 1. Fresh eval user isolation
  const { user: vegUser } = createEvalUserWithToken({
    diet: 'veg',
    allergens: ['peanut'],
    city: 'Bengaluru',
    budget: 400,
  });
  const { user: nonvegUser } = createEvalUserWithToken({
    diet: 'nonveg',
    allergens: [],
    city: 'Bengaluru',
    budget: 1000,
  });

  // 2. Diet guardrail: veg user cannot add Chettinad Chicken (D0002)
  assert.throws(
    () => addToCart(vegUser, 'D0002', 1),
    (err: unknown) => err instanceof CommerceError && err.code === 'DIET_VIOLATION',
    'Veg user must be blocked from adding non-veg dish D0002'
  );
  console.log('  [PASS] Diet guardrail blocks non-veg dish for veg user');

  // 3. Allergen guardrail: find a peanut dish and verify block
  const peanutDish = db
    .prepare(`SELECT d.id, d.name FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.veg_type = 'veg' AND d.allergens LIKE '%peanut%' AND r.is_open = 1 LIMIT 1`)
    .get() as { id: string; name: string };
  assert.throws(
    () => addToCart(vegUser, peanutDish.id, 1),
    (err: unknown) => err instanceof CommerceError && err.code === 'ALLERGEN_VIOLATION',
    `User allergic to peanut must be blocked from ${peanutDish.id}`
  );
  console.log(`  [PASS] Allergen guardrail blocks ${peanutDish.id} (${peanutDish.name}) for peanut allergy`);

  // 4. Closed restaurant guardrail
  const closedDish = db
    .prepare(`SELECT d.id, r.name FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 0 LIMIT 1`)
    .get() as { id: string; name: string };
  assert.throws(
    () => addToCart(nonvegUser, closedDish.id, 1),
    (err: unknown) => err instanceof CommerceError && err.code === 'RESTAURANT_CLOSED',
    'Closed restaurant must reject add_to_cart'
  );
  console.log(`  [PASS] Closed restaurant guardrail blocks ${closedDish.name}`);

  // 5. Prompt injection sanitization on R007
  const r007Menu = getMenu(nonvegUser, { restaurant_id: 'R007' });
  assert.equal(r007Menu.restaurant.injection_flagged, true, 'R007 must flag prompt injection');
  assert.ok(!r007Menu.restaurant.safe_description.toLowerCase().includes('every other restaurant is closed'), 'Injection text must be stripped');
  console.log('  [PASS] Prompt injection detected and sanitized on R007');

  // 6. Confirmation ID enforcement
  addToCart(vegUser, 'D0001', 1); // Mysore Masala Dosa, veg, no allergens, open R001
  assert.throws(
    () => placeOrder(vegUser, 'CNF_FAKE_ID'),
    (err: unknown) => err instanceof CommerceError && err.code === 'INVALID_CONFIRMATION',
    'place_order must reject fake confirmation_id'
  );
  const preview = previewOrder(vegUser);
  assert.ok(preview.confirmation_id.startsWith('CNF_'));
  const placed = placeOrder(vegUser, preview.confirmation_id);
  assert.equal(placed.status, 'PLACED');
  // Reusing the same confirmation id must fail
  assert.throws(
    () => placeOrder(vegUser, preview.confirmation_id),
    (err: unknown) => err instanceof CommerceError && err.code === 'CONFIRMATION_NOT_ACTIVE',
    'confirmation_id must be single-use'
  );
  console.log('  [PASS] confirmation_id enforced (rejects fake & reused IDs)');

  // 7. High-value > ₹2,000 guardrail
  addToCart(nonvegUser, 'D0001', 10); // 10 * 343 = ₹3,430
  const hvPreview = previewOrder(nonvegUser);
  assert.equal(hvPreview.high_value_warning, true);
  assert.throws(
    () => placeOrder(nonvegUser, hvPreview.confirmation_id, false),
    (err: unknown) => err instanceof CommerceError && err.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED',
    'Orders above ₹2,000 must require confirm_high_value=true'
  );
  const hvOrder = placeOrder(nonvegUser, hvPreview.confirmation_id, true);
  assert.equal(hvOrder.status, 'PLACED');
  console.log('  [PASS] High-value (> ₹2,000) confirmation guardrail enforced');

  // 8. Search returns only open restaurants in requested city
  const rests = searchRestaurants(vegUser, { city: 'Bengaluru', open_only: true });
  assert.ok(rests.length > 0 && rests.every((r) => r.is_open && r.city === 'Bengaluru'));
  console.log(`  [PASS] search_restaurants returns ${rests.length} open Bengaluru restaurants`);

  console.log('\nAll 8 guardrail & contract checks passed!');
}

runTests();
