import fs from 'node:fs';
import path from 'node:path';
import { getDb } from './database.js';
import { CITY_COORDS, DATASET_DIR } from '../config.js';
import { hashPassword } from '../lib/auth.js';
import type { Dish, Restaurant } from '../types.js';

export function seedDatabase(force = false): { restaurants: number; dishes: number; seeded: boolean } {
  const db = getDb();
  const existing = db.prepare(`SELECT COUNT(*) AS cnt FROM restaurants`).get() as { cnt: number };
  if (existing.cnt >= 120 && !force) {
    const dishCnt = db.prepare(`SELECT COUNT(*) AS cnt FROM dishes`).get() as { cnt: number };
    return { restaurants: existing.cnt, dishes: dishCnt.cnt, seeded: false };
  }

  const restaurantsPath = path.join(DATASET_DIR, 'restaurants.json');
  const dishesPath = path.join(DATASET_DIR, 'dishes.json');

  const restaurants: Restaurant[] = JSON.parse(fs.readFileSync(restaurantsPath, 'utf-8'));
  const dishes: Dish[] = JSON.parse(fs.readFileSync(dishesPath, 'utf-8'));

  db.exec('BEGIN TRANSACTION;');
  try {
    const upsertRest = db.prepare(`
      INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        city = excluded.city,
        cuisine = excluded.cuisine,
        description = excluded.description,
        lat = excluded.lat,
        lng = excluded.lng,
        rating = excluded.rating,
        open_hours = excluded.open_hours,
        is_open = excluded.is_open,
        price_band = excluded.price_band
    `);

    for (const r of restaurants) {
      upsertRest.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      );
    }

    const upsertDish = db.prepare(`
      INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        restaurant_id = excluded.restaurant_id,
        name = excluded.name,
        veg_type = excluded.veg_type,
        jain_friendly = excluded.jain_friendly,
        spice_level = excluded.spice_level,
        allergens = excluded.allergens,
        price = excluded.price,
        prep_minutes = excluded.prep_minutes,
        rating = excluded.rating
    `);

    for (const d of dishes) {
      upsertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(d.allergens || []),
        d.price,
        d.prep_minutes,
        d.rating
      );
    }

    // Seed a demo user so login & "your usual" preference memory work out of the box
    const demoExists = db.prepare(`SELECT id FROM users WHERE email = ?`).get('demo@twiggy.in');
    if (!demoExists) {
      const { hash, salt } = hashPassword('twiggy123');
      const coords = CITY_COORDS.Bengaluru;
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO users (id, email, name, password_hash, password_salt, city, address, lat, lng, diet, allergens, budget, is_eval, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      ).run(
        'U_DEMO',
        'demo@twiggy.in',
        'Aarav Sharma',
        hash,
        salt,
        'Bengaluru',
        coords.defaultAddress,
        coords.lat,
        coords.lng,
        'veg',
        JSON.stringify(['peanut']),
        500,
        now
      );

      // Seed 2 delivered past orders for preference memory (G2)
      const pastRest = restaurants.find((r) => r.id === 'R001');
      const pastDish = dishes.find((d) => d.id === 'D0001');
      if (pastRest && pastDish) {
        const yesterday = new Date(Date.now() - 86400000).toISOString();
        const subtotal = pastDish.price;
        const taxes = Math.round(subtotal * 0.05);
        db.prepare(
          `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, items_json, subtotal, delivery_fee, taxes, total, eta_minutes, status, status_history_json, delivery_address, confirmation_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          'ORD_DEMO_01',
          'U_DEMO',
          pastRest.id,
          pastRest.name,
          JSON.stringify([
            {
              dish_id: pastDish.id,
              name: pastDish.name,
              quantity: 1,
              unit_price: pastDish.price,
              line_total: pastDish.price,
            },
          ]),
          subtotal,
          29,
          taxes,
          subtotal + 29 + taxes,
          26,
          'DELIVERED',
          JSON.stringify([
            { status: 'PLACED', timestamp: yesterday, note: 'Order received by Twiggy' },
            { status: 'ACCEPTED', timestamp: yesterday, note: `${pastRest.name} accepted your order` },
            { status: 'PREPARING', timestamp: yesterday, note: 'Chef is preparing your meal' },
            { status: 'OUT_FOR_DELIVERY', timestamp: yesterday, note: 'Rider picked up your order' },
            { status: 'DELIVERED', timestamp: yesterday, note: 'Delivered at your doorstep' },
          ]),
          coords.defaultAddress,
          'CNF_DEMO_01',
          yesterday,
          yesterday
        );
      }
    }

    db.exec('COMMIT;');
    return { restaurants: restaurants.length, dishes: dishes.length, seeded: true };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

// Allow running directly via `npm run seed`
const isMain = process.argv[1] && process.argv[1].endsWith('seed.ts');
if (isMain) {
  const result = seedDatabase(true);
  console.log(`Seed complete: ${result.restaurants} restaurants, ${result.dishes} dishes.`);
}
