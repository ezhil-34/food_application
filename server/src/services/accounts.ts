import crypto from 'node:crypto';
import { config } from '../config.js';
import { canonicalAllergenList } from '../lib/allergens.js';
import { AppError } from '../lib/errors.js';
import { distanceKm } from '../lib/geo.js';
import { hashPassword, randomToken, readableId, sha256, verifyPassword } from '../lib/secrets.js';
import type { Store } from '../store/index.js';
import type { Diet, GeoPoint, Role, User } from '../types.js';
import type { Catalogue } from './catalogue.js';
import type { InviteService } from './invites.js';

interface UserDoc extends Omit<User, 'role' | 'allergens_confirmed'> {
  role: string;
  /** Missing on accounts made before the app asked. */
  allergens_confirmed?: boolean;
  password_hash: string | null;
  password_salt: string | null;
}

export type SessionKind = 'web' | 'mcp' | 'eval';

/**
 * Where each kind of token works. A token handed to an outside assistant opens /mcp only,
 * so it can never edit the allergies that protect its owner.
 */
export const TOKEN_SCOPES: Record<'api' | 'mcp', readonly SessionKind[]> = {
  api: ['web', 'eval'],
  mcp: ['mcp', 'eval'],
};

interface SessionDoc {
  /** SHA-256 of the token. The token itself is never stored. */
  id: string;
  user_id: string;
  kind: SessionKind;
  label: string;
  hint: string;
  created_at: string;
  expires_at: string;
}

export interface ProfileInput {
  name?: string;
  city?: string;
  address?: string;
  location?: GeoPoint;
  diet?: Diet;
  allergens?: string[];
  budget?: number;
}

const toUser = (doc: UserDoc): User => ({
  id: doc.id,
  email: doc.email,
  name: doc.name,
  // Partner rights only come from an invite code. Older "hotel" accounts were self-registered.
  role: doc.role === 'partner' ? 'partner' : 'user',
  restaurant_id: doc.role === 'partner' ? doc.restaurant_id : null,
  city: doc.city,
  address: doc.address,
  lat: doc.lat,
  lng: doc.lng,
  diet: doc.diet,
  allergens: canonicalAllergenList(doc.allergens),
  allergens_confirmed: doc.allergens_confirmed ?? doc.allergens.length > 0,
  budget: doc.budget,
  sandbox: doc.sandbox ?? false,
  created_at: doc.created_at,
});

export class AccountService {
  /** Checked when an email is unknown, so both failures take the same time. */
  private readonly decoy = hashPassword(crypto.randomUUID());

  constructor(
    private readonly store: Store,
    private readonly catalogue: Catalogue,
    private readonly invites: InviteService,
  ) {}

  private resolveProfile(input: ProfileInput, current?: User) {
    const city =
      input.city === undefined && current
        ? current.city
        : this.catalogue.requireCity(input.city ?? this.catalogue.cities[0]!);
    const centre = this.catalogue.centreOf(city);
    const moved = !current || city !== current.city;
    if (input.location && distanceKm(input.location, centre) > config.DELIVERY_RADIUS_KM) {
      throw new AppError('OUT_OF_DELIVERY_RANGE', `That location is outside our ${city} delivery area.`);
    }
    const { lat, lng } = input.location ?? (moved ? centre : current);
    return {
      name: input.name?.trim() ?? current?.name ?? 'Guest',
      city,
      address: input.address?.trim() || (moved ? `${city} city centre` : current.address),
      lat,
      lng,
      diet: input.diet ?? current?.diet ?? config.DEFAULT_DIET,
      allergens: input.allergens ? canonicalAllergenList(input.allergens) : (current?.allergens ?? []),
      allergens_confirmed: input.allergens !== undefined || (current?.allergens_confirmed ?? false),
      budget: input.budget ?? current?.budget ?? config.DEFAULT_BUDGET,
    };
  }

  private newUser(input: ProfileInput, extra: Partial<UserDoc>): UserDoc {
    const id = readableId('U', 8);
    return {
      id,
      email: `${id.toLowerCase()}@sandbox.invalid`,
      role: 'user',
      restaurant_id: null,
      sandbox: false,
      password_hash: null,
      password_salt: null,
      created_at: new Date().toISOString(),
      ...this.resolveProfile(input),
      ...extra,
    };
  }

  async signUp(
    input: ProfileInput & { email: string; password: string; name: string },
    partner?: { restaurant_id: string; invite_code: string },
  ): Promise<User> {
    const partnerFields: Partial<UserDoc> = {};
    let profile: ProfileInput = input;
    if (partner) {
      const restaurant = this.catalogue.restaurant(partner.restaurant_id);
      partnerFields.role = 'partner';
      partnerFields.restaurant_id = restaurant.id;
      profile = { ...input, city: restaurant.city, address: restaurant.name };
    }

    const email = input.email.trim().toLowerCase();
    const { hash, salt } = await hashPassword(input.password);
    const doc = this.newUser(profile, { ...partnerFields, email, password_hash: hash, password_salt: salt });
    await this.store.transaction(async (tx) => {
      if ((await tx.find('users', { email })).length > 0) {
        throw new AppError('EMAIL_TAKEN', 'An account with this email already exists.', 409);
      }
      const spendInvite =
        partner && doc.restaurant_id
          ? await this.invites.claim(tx, doc.restaurant_id, partner.invite_code, doc.id)
          : null;
      spendInvite?.();
      tx.set('users', doc.id, doc);
    });
    return toUser(doc);
  }

  /** Restaurants that a real person signs in for. */
  async staffedRestaurants(): Promise<Set<string>> {
    const partners = await this.store.find<UserDoc>('users', { role: 'partner', sandbox: false });
    return new Set(partners.flatMap(({ restaurant_id }) => restaurant_id ?? []));
  }

  /** `door` is the sign-in page that was used. The wrong one is only named once the password is right. */
  async signIn(email: string, password: string, door?: Role): Promise<User> {
    const [doc] = await this.store.find<UserDoc>('users', { email: email.trim().toLowerCase() });
    const stored =
      doc?.password_hash && doc.password_salt ? { hash: doc.password_hash, salt: doc.password_salt } : await this.decoy;
    const matches = await verifyPassword(password, stored);
    if (!doc?.password_hash || !matches) {
      throw new AppError('INVALID_CREDENTIALS', 'Email or password is incorrect.', 401);
    }
    const user = toUser(doc);
    if (door && user.role !== door) {
      throw new AppError(
        'WRONG_SIGN_IN',
        user.role === 'partner'
          ? 'This account belongs to a restaurant. Use the restaurant sign-in.'
          : 'This account is for ordering food. Use the customer sign-in.',
        403,
      );
    }
    return user;
  }

  /** Throwaway account for demos and automated tests. */
  async createSandboxUser(input: ProfileInput, partnerOf?: string): Promise<User> {
    const doc = this.newUser(input, {
      sandbox: true,
      ...(partnerOf ? { role: 'partner', restaurant_id: partnerOf } : {}),
    });
    await this.store.set('users', doc.id, doc);
    return toUser(doc);
  }

  async updateProfile(user: User, patch: ProfileInput): Promise<User> {
    return this.store.transaction(async (tx) => {
      const doc = await tx.get<UserDoc>('users', user.id);
      if (!doc) throw new AppError('UNAUTHENTICATED', 'This account no longer exists.', 401);
      const next: UserDoc = { ...doc, ...this.resolveProfile(patch, toUser(doc)) };
      tx.set('users', user.id, next);
      return toUser(next);
    });
  }

  async issueToken(user: User, kind: SessionKind, label = ''): Promise<{ token: string; expires_at: string }> {
    const token = randomToken('twg');
    const ttl = kind === 'eval' ? config.EVAL_TOKEN_TTL_MS : config.SESSION_TTL_MS;
    const session: SessionDoc = {
      id: sha256(token),
      user_id: user.id,
      kind,
      label,
      hint: token.slice(-4),
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + ttl).toISOString(),
    };
    await this.store.set('sessions', session.id, session);
    return { token, expires_at: session.expires_at };
  }

  async authenticate(token: string, scope: keyof typeof TOKEN_SCOPES): Promise<User | null> {
    const id = sha256(token);
    const session = await this.store.get<SessionDoc>('sessions', id);
    if (!session || !TOKEN_SCOPES[scope].includes(session.kind)) return null;
    if (Date.parse(session.expires_at) <= Date.now()) {
      await this.store.delete('sessions', id);
      return null;
    }
    const doc = await this.store.get<UserDoc>('users', session.user_id);
    return doc ? toUser(doc) : null;
  }

  revoke(token: string): Promise<void> {
    return this.store.delete('sessions', sha256(token));
  }

  async listAssistants(user: User) {
    const sessions = await this.store.find<SessionDoc>('sessions', { user_id: user.id, kind: 'mcp' });
    return sessions
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(({ id, label, hint, created_at, expires_at }) => ({ id, label, hint, created_at, expires_at }));
  }

  async revokeAssistant(user: User, sessionId: string): Promise<void> {
    const session = await this.store.get<SessionDoc>('sessions', sessionId);
    if (!session || session.user_id !== user.id || session.kind !== 'mcp') {
      throw new AppError('TOKEN_NOT_FOUND', 'That access token does not exist.', 404);
    }
    await this.store.delete('sessions', sessionId);
  }
}
