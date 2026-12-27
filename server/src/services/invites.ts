import crypto from 'node:crypto';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { randomToken, safeEqual, sha256 } from '../lib/secrets.js';
import type { Store } from '../store/index.js';
import type { StoreTransaction } from '../store/types.js';
import type { PartnerInvite } from '../types.js';
import type { Catalogue } from './catalogue.js';

interface InviteDoc {
  /** SHA-256 of the code. The code itself is shown once and never stored. */
  id: string;
  restaurant_id: string;
  hint: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  used_by: string | null;
}

/** Permanent codes from before single-use invites. Accepted only while PARTNER_INVITE_SECRET is set. */
export function signedInviteCode(restaurantId: string): string | null {
  if (!config.PARTNER_INVITE_SECRET) return null;
  return crypto
    .createHmac('sha256', config.PARTNER_INVITE_SECRET)
    .update(restaurantId)
    .digest('base64url')
    .slice(0, 20);
}

const statusOf = (doc: InviteDoc): PartnerInvite['status'] =>
  doc.used_at ? 'used' : Date.parse(doc.expires_at) <= Date.now() ? 'expired' : 'active';

/** An invite lets one person open one restaurant's kitchen, once. */
export class InviteService {
  constructor(
    private readonly store: Store,
    private readonly catalogue: Catalogue,
  ) {}

  private view(doc: InviteDoc): PartnerInvite {
    const { id, hint, created_at, expires_at, used_at } = doc;
    const { id: restaurant_id, name, city } = this.catalogue.restaurant(doc.restaurant_id);
    return {
      id,
      restaurant_id,
      restaurant_name: name,
      city,
      hint,
      status: statusOf(doc),
      created_at,
      expires_at,
      used_at,
    };
  }

  async create(restaurantId: string): Promise<{ code: string; invite: PartnerInvite }> {
    const restaurant = this.catalogue.restaurant(restaurantId);
    const code = randomToken('inv');
    const doc: InviteDoc = {
      id: sha256(code),
      restaurant_id: restaurant.id,
      hint: code.slice(-4),
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + config.INVITE_TTL_MS).toISOString(),
      used_at: null,
      used_by: null,
    };
    await this.store.set('partner_invites', doc.id, doc);
    return { code, invite: this.view(doc) };
  }

  async list(): Promise<PartnerInvite[]> {
    return (await this.store.find<InviteDoc>('partner_invites', {}))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((doc) => this.view(doc));
  }

  async revoke(id: string): Promise<void> {
    await this.store.transaction(async (tx) => {
      const doc = await tx.get<InviteDoc>('partner_invites', id);
      if (!doc) throw new AppError('INVITE_NOT_FOUND', 'That invite does not exist.', 404);
      if (doc.used_at) throw new AppError('INVITE_USED', 'That invite was already used, so it cannot be revoked.', 409);
      tx.delete('partner_invites', id);
    });
  }

  /** Reads and checks the invite. Call the returned function to spend it in the same transaction. */
  async claim(tx: StoreTransaction, restaurantId: string, rawCode: string, userId: string): Promise<() => void> {
    const code = rawCode.trim();
    const signed = signedInviteCode(restaurantId);
    if (signed && safeEqual(code, signed)) return () => {};

    const doc = await tx.get<InviteDoc>('partner_invites', sha256(code));
    if (!doc || doc.restaurant_id !== restaurantId) {
      throw new AppError('INVALID_INVITE', 'That invite code is not valid for this restaurant.', 403);
    }
    const status = statusOf(doc);
    if (status !== 'active') {
      throw new AppError(
        status === 'used' ? 'INVITE_USED' : 'INVITE_EXPIRED',
        `That invite code ${status === 'used' ? 'was already used' : 'has expired'}. Ask Twiggy for a new one.`,
        403,
      );
    }
    return () => tx.set('partner_invites', doc.id, { ...doc, used_at: new Date().toISOString(), used_by: userId });
  }
}
