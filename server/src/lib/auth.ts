import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/database.js';
import { CITY_COORDS, TOKEN_TTL_MS } from '../config.js';
import { normalizeAllergen } from './guardrails.js';
import type { Diet, User } from '../types.js';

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

export function mapUserRow(row: Record<string, unknown>): User {
  let allergens: string[] = [];
  try {
    allergens = JSON.parse(String(row.allergens || '[]'));
  } catch {
    allergens = [];
  }
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    city: String(row.city),
    address: String(row.address),
    lat: Number(row.lat),
    lng: Number(row.lng),
    diet: String(row.diet) as Diet,
    allergens,
    budget: Number(row.budget),
    is_eval: Boolean(row.is_eval),
    created_at: String(row.created_at),
  };
}

export function createSession(userId: string): string {
  const db = getDb();
  const token = `twg_${crypto.randomBytes(24).toString('base64url')}`;
  const now = new Date();
  const expires = new Date(now.getTime() + TOKEN_TTL_MS);
  db.prepare(
    `INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`
  ).run(token, userId, now.toISOString(), expires.toISOString());
  return token;
}

export function getUserByToken(token: string): User | null {
  if (!token) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT u.*, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (new Date(String(row.expires_at)).getTime() < Date.now()) {
    db.prepare(`DELETE FROM sessions WHERE token = ?`).run(token);
    return null;
  }
  return mapUserRow(row);
}

export function createEvalUserWithToken(profile: {
  diet?: Diet;
  allergens?: string[];
  city?: string;
  budget?: number;
  name?: string;
}): { user: User; token: string } {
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

  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, password_salt, city, address, lat, lng, diet, allergens, budget, is_eval, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    id,
    email,
    profile.name || 'Eval User',
    hash,
    salt,
    city,
    coords.defaultAddress,
    coords.lat,
    coords.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    now
  );

  const row = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as Record<string, unknown>;
  const user = mapUserRow(row);
  const token = createSession(user.id);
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

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Missing Authorization Bearer token' });
    return;
  }
  const user = getUserByToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired bearer token' });
    return;
  }
  req.user = user;
  req.token = token;
  next();
}
