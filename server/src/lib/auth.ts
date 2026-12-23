import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { COLLECTIONS, getDb } from '../db/database.js';
import { CITY_COORDS, TOKEN_TTL_MS } from '../config.js';
import { normalizeAllergen } from './guardrails.js';
import type { Diet, User, UserRole } from '../types.js';

export function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash, salt: actualSalt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function mapUserDoc(data: Record<string, unknown>): User {
  const allergensRaw = data.allergens;
  const allergens = Array.isArray(allergensRaw) ? allergensRaw.map(String) : [];
  const role: UserRole = data.role === 'hotel' ? 'hotel' : 'user';
  return {
    id: String(data.id),
    email: String(data.email),
    name: String(data.name),
    role,
    restaurant_id: data.restaurant_id ? String(data.restaurant_id) : null,
    city: String(data.city),
    address: String(data.address),
    lat: Number(data.lat),
    lng: Number(data.lng),
    diet: String(data.diet) as Diet,
    allergens,
    budget: Number(data.budget),
    is_eval: Boolean(data.is_eval),
    created_at: String(data.created_at),
  };
}

export async function createSession(userId: string): Promise<string> {
  const db = getDb();
  const token = `twg_${crypto.randomBytes(24).toString('base64url')}`;
  const now = new Date();
  const expires = new Date(now.getTime() + TOKEN_TTL_MS);
  await db.collection(COLLECTIONS.sessions).doc(token).set({
    token,
    user_id: userId,
    created_at: now.toISOString(),
    expires_at: expires.toISOString(),
  });
  return token;
}

export async function getUserByToken(token: string): Promise<User | null> {
  if (!token) return null;
  const db = getDb();
  const sessionRef = db.collection(COLLECTIONS.sessions).doc(token);
  const sessionSnap = await sessionRef.get();
  if (!sessionSnap.exists) return null;

  const session = sessionSnap.data()!;
  if (new Date(String(session.expires_at)).getTime() < Date.now()) {
    await sessionRef.delete();
    return null;
  }

  const userSnap = await db.collection(COLLECTIONS.users).doc(String(session.user_id)).get();
  if (!userSnap.exists) return null;
  return mapUserDoc(userSnap.data()!);
}

export async function createEvalUserWithToken(profile: {
  diet?: Diet;
  allergens?: string[];
  city?: string;
  budget?: number;
  name?: string;
}): Promise<{ user: User; token: string }> {
  const db = getDb();
  const city = profile.city && CITY_COORDS[profile.city] ? profile.city : 'Bengaluru';
  const coords = CITY_COORDS[city];
  const diet: Diet =
    profile.diet && ['veg', 'jain', 'eggetarian', 'nonveg'].includes(profile.diet)
      ? profile.diet
      : 'veg';
  const allergens = [...new Set((profile.allergens || []).map(normalizeAllergen).filter(Boolean))];
  const budget = Math.max(50, Number(profile.budget || 500));
  const id = `U_EVAL_${crypto.randomUUID().slice(0, 8)}`;
  const email = `${id.toLowerCase()}@eval.twiggy.local`;
  const { hash, salt } = hashPassword(crypto.randomBytes(16).toString('hex'));
  const now = new Date().toISOString();

  const userDoc = {
    id,
    email,
    name: profile.name || 'Eval User',
    role: 'user' as UserRole,
    restaurant_id: null,
    password_hash: hash,
    password_salt: salt,
    city,
    address: coords.defaultAddress,
    lat: coords.lat,
    lng: coords.lng,
    diet,
    allergens,
    budget,
    is_eval: true,
    created_at: now,
  };

  await db.collection(COLLECTIONS.users).doc(id).set(userDoc);
  const user = mapUserDoc(userDoc);
  const token = await createSession(user.id);
  return { user, token };
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const queryToken = req.query.token;
  if (typeof queryToken === 'string' && queryToken.trim()) {
    return queryToken.trim();
  }
  return null;
}

export interface AuthenticatedRequest extends Request {
  user?: User;
  token?: string;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Missing Authorization Bearer token' });
      return;
    }
    const user = await getUserByToken(token);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired bearer token' });
      return;
    }
    req.user = user;
    req.token = token;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(role: UserRole) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.role !== role) {
      res.status(403).json({ error: `This action requires a ${role} account.` });
      return;
    }
    next();
  };
}
