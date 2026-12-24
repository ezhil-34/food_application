import { partnerInviteCode } from '../src/services/accounts.js';

const restaurantId = process.argv[2]?.trim().toUpperCase();
if (!restaurantId) {
  console.error('Usage: npm run partner:invite -- R001');
  process.exit(1);
}
const code = partnerInviteCode(restaurantId);
if (!code) {
  console.error('Set PARTNER_INVITE_SECRET in server/.env first.');
  process.exit(1);
}
console.log(`Invite code for ${restaurantId}: ${code}`);
