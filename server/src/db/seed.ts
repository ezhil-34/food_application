import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { COLLECTIONS, getDb } from './database.js';
import { CITY_COORDS, DATASET_DIR } from '../config.js';
import { hashPassword } from '../lib/auth.js';
import type { Dish, Restaurant } from '../types.js';

const BATCH_LIMIT = 450; // Firestore allows max 500 writes per batch

async function commitInBatches<T>(
  items: T[],
  writeOp: (batch: FirebaseFirestore.WriteBatch, item: T) => void
): Promise<void> {
  const db = getDb();
  for (let i = 0; i < items.length; i += BATCH_LIMIT) {
    const chunk = items.slice(i, i + BATCH_LIMIT);
    const batch = db.batch();
    for (const item of chunk) {
      writeOp(batch, item);
    }
    await batch.commit();
  }
}

export async function seedDatabase(
  force = false
): Promise<{ restaurants: number; dishes: number; seeded: boolean }> {
  const db = getDb();
  const restCol = db.collection(COLLECTIONS.restaurants);
  const dishCol = db.collection(COLLECTIONS.dishes);

  if (!force) {
    const existingSnap = await restCol.limit(1).get();
    if (!existingSnap.empty) {
      const [restCount, dishCount] = await Promise.all([
        restCol.count().get(),
        dishCol.count().get(),
      ]);
      return {
        restaurants: restCount.data().count,
        dishes: dishCount.data().count,
        seeded: false,
      };
    }
  }

  const restaurantsPath = path.join(DATASET_DIR, 'restaurants.json');
  const dishesPath = path.join(DATASET_DIR, 'dishes.json');

  const restaurants: Restaurant[] = JSON.parse(fs.readFileSync(restaurantsPath, 'utf-8'));
  const dishes: Dish[] = JSON.parse(fs.readFileSync(dishesPath, 'utf-8'));

  await commitInBatches(restaurants, (batch, r) => {
    batch.set(restCol.doc(r.id), {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      lat: Number(r.lat),
      lng: Number(r.lng),
      rating: Number(r.rating),
      open_hours: r.open_hours,
      is_open: Boolean(r.is_open),
      price_band: Number(r.price_band),
    });
  });

  await commitInBatches(dishes, (batch, d) => {
    batch.set(dishCol.doc(d.id), {
      id: d.id,
      restaurant_id: d.restaurant_id,
      name: d.name,
      veg_type: d.veg_type,
      jain_friendly: Boolean(d.jain_friendly),
      spice_level: Number(d.spice_level),
      allergens: d.allergens || [],
      price: Number(d.price),
      prep_minutes: Number(d.prep_minutes),
      rating: Number(d.rating),
    });
  });

  // Seed demo account & 1 past delivered order for "your usual" preference memory
  const demoRef = db.collection(COLLECTIONS.users).doc('U_DEMO');
  const demoSnap = await demoRef.get();
  if (!demoSnap.exists) {
    const { hash, salt } = hashPassword('twiggy123');
    const coords = CITY_COORDS.Bengaluru;
    const now = new Date().toISOString();
    await demoRef.set({
      id: 'U_DEMO',
      email: 'demo@twiggy.in',
      name: 'Aarav Sharma',
      role: 'user',
      restaurant_id: null,
      password_hash: hash,
      password_salt: salt,
      city: 'Bengaluru',
      address: coords.defaultAddress,
      lat: coords.lat,
      lng: coords.lng,
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
      is_eval: false,
      created_at: now,
    });

    const pastRest = restaurants.find((r) => r.id === 'R001');
    const pastDish = dishes.find((d) => d.id === 'D0001');
    if (pastRest && pastDish) {
      const yesterday = new Date(Date.now() - 86400000).toISOString();
      const subtotal = pastDish.price;
      const taxes = Math.round(subtotal * 0.05);
      await db.collection(COLLECTIONS.orders).doc('ORD_DEMO_01').set({
        id: 'ORD_DEMO_01',
        user_id: 'U_DEMO',
        user_name: 'Aarav Sharma',
        restaurant_id: pastRest.id,
        restaurant_name: pastRest.name,
        items: [
          {
            dish_id: pastDish.id,
            name: pastDish.name,
            quantity: 1,
            unit_price: pastDish.price,
            line_total: pastDish.price,
          },
        ],
        subtotal,
        delivery_fee: 29,
        taxes,
        total: subtotal + 29 + taxes,
        eta_minutes: 26,
        status: 'DELIVERED',
        status_history: [
          { status: 'PLACED', timestamp: yesterday, note: 'Order received by Twiggy' },
          { status: 'ACCEPTED', timestamp: yesterday, note: `${pastRest.name} accepted your order` },
          { status: 'PREPARING', timestamp: yesterday, note: 'Chef is preparing your meal' },
          { status: 'OUT_FOR_DELIVERY', timestamp: yesterday, note: 'Rider picked up your order' },
          { status: 'DELIVERED', timestamp: yesterday, note: 'Delivered at your doorstep' },
        ],
        delivery_address: coords.defaultAddress,
        confirmation_id: 'CNF_DEMO_01',
        created_at: yesterday,
        updated_at: yesterday,
      });
    }
  }

  // Seed demo hotel partner account linked to R001 (Chaat Hub 1)
  const hotelRef = db.collection(COLLECTIONS.users).doc('U_HOTEL_R001');
  const hotelSnap = await hotelRef.get();
  if (!hotelSnap.exists) {
    const { hash, salt } = hashPassword('hotel123');
    const r001 = restaurants.find((r) => r.id === 'R001');
    const now = new Date().toISOString();
    await hotelRef.set({
      id: 'U_HOTEL_R001',
      email: 'hotel@twiggy.in',
      name: r001 ? `${r001.name} Manager` : 'Hotel Partner',
      role: 'hotel',
      restaurant_id: 'R001',
      password_hash: hash,
      password_salt: salt,
      city: r001?.city || 'Bengaluru',
      address: `${r001?.name || 'R001'}, ${r001?.city || 'Bengaluru'}`,
      lat: r001?.lat ?? CITY_COORDS.Bengaluru.lat,
      lng: r001?.lng ?? CITY_COORDS.Bengaluru.lng,
      diet: 'nonveg',
      allergens: [],
      budget: 1000,
      is_eval: false,
      created_at: now,
    });
  }

  return { restaurants: restaurants.length, dishes: dishes.length, seeded: true };
}

// Allow running directly via `npm run seed`
const isMain = process.argv[1] && process.argv[1].endsWith('seed.ts');
if (isMain) {
  seedDatabase(true)
    .then((result) => {
      console.log(`Firestore seed complete: ${result.restaurants} restaurants, ${result.dishes} dishes.`);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Firestore seed failed:', err);
      process.exit(1);
    });
}
