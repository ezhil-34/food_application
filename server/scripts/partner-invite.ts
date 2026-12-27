import { createServices } from '../src/services/index.js';
import { openStore } from '../src/store/index.js';

const restaurantId = process.argv[2];
if (!restaurantId) {
  console.error('Usage: npm run partner:invite -- R001');
  process.exit(1);
}
const store = await openStore();
try {
  const { code, invite } = await (await createServices(store)).invites.create(restaurantId);
  const { restaurant_name, city, restaurant_id, expires_at } = invite;
  console.log(`Works once, until ${new Date(expires_at).toLocaleString()}.`);
  console.log(`Invite code for ${restaurant_name}, ${city} (${restaurant_id}): ${code}`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await store.close();
}
