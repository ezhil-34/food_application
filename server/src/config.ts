import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';
import { DIETS } from './types.js';

export const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT_DIR = path.resolve(SERVER_DIR, '..');

dotenv.config({ path: path.join(SERVER_DIR, '.env'), quiet: true });

const flag = (fallback: boolean) =>
  z
    .enum(['true', 'false'])
    .default(fallback ? 'true' : 'false')
    .transform((value) => value === 'true');

const list = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

const optional = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined);

const isTimeZone = (name: string) => {
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: name }));
  } catch {
    return false;
  }
};

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3001),
  /** Extra browser origins allowed to call the REST API. Same-origin always works. */
  CORS_ORIGINS: list,
  /** Number of reverse proxies in front of the app; needed for correct client IPs. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),

  DATA_STORE: z.enum(['auto', 'sqlite', 'firestore']).default('auto'),
  SQLITE_PATH: z.string().default(path.join(SERVER_DIR, 'data', 'twiggy-local.db')),
  DATASET_DIR: z.string().default(path.join(ROOT_DIR, 'twiggy_genie_v1')),
  /** Allergens, city nicknames and landing page examples. */
  REFERENCE_DIR: z.string().default(path.join(SERVER_DIR, 'reference')),
  FIREBASE_PROJECT_ID: optional,
  FIREBASE_CLIENT_EMAIL: optional,
  FIREBASE_PRIVATE_KEY: optional,
  FIREBASE_SERVICE_ACCOUNT_JSON: optional,
  GOOGLE_APPLICATION_CREDENTIALS: optional,
  FIRESTORE_DATABASE_ID: optional,

  DELIVERY_FEE: z.coerce.number().min(0).default(29),
  TAX_RATE: z.coerce.number().min(0).max(1).default(0.05),
  HIGH_VALUE_THRESHOLD: z.coerce.number().positive().default(2000),
  DEFAULT_BUDGET: z.coerce.number().positive().default(500),
  /** Used when an API caller names no diet. The web app always asks. */
  DEFAULT_DIET: z.enum(DIETS).default('veg'),
  MAX_ITEM_QUANTITY: z.coerce.number().int().positive().default(50),
  CONFIRMATION_TTL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(5 * MINUTE),

  /** City traffic model: travel = dispatch buffer + distance * minutes per km. */
  TRAVEL_MINUTES_PER_KM: z.coerce.number().positive().default(2.5),
  DISPATCH_BUFFER_MINUTES: z.coerce.number().min(0).default(4),
  DELIVERY_RADIUS_KM: z.coerce.number().positive().default(50),
  /** Off by default: the preview warns about a far-away restaurant instead of refusing it. */
  ENFORCE_DELIVERY_RADIUS: flag(false),

  /** The code a customer gives the rider. Wrong tries are counted per delivery. */
  DELIVERY_CODE_LENGTH: z.coerce.number().int().min(4).max(8).default(6),
  DELIVERY_CODE_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  DELIVERY_CODE_LOCK_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * MINUTE),
  MAX_GROUP_PARTICIPANTS: z.coerce.number().int().positive().default(20),

  ORDER_STAGE_INTERVAL_MS: z.coerce.number().int().positive().default(20_000),

  SESSION_TTL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(30 * DAY),
  EVAL_TOKEN_TTL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(7 * DAY),

  /** Opens the admin page, where invite codes are made. The page is off without it. */
  ADMIN_KEY: optional.refine((value) => !value || /^\S{24,}$/.test(value), 'Use at least 24 characters, no spaces.'),
  INVITE_TTL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(7 * DAY),
  /** Keeps old permanent invite codes working. New installs should leave it empty. */
  PARTNER_INVITE_SECRET: optional,
  DEMO_ENABLED: flag(true),
  DEMO_PARTNER_RESTAURANT_ID: optional,

  /** Any OpenAI-compatible chat completions endpoint: Gemini, Groq, OpenRouter, OpenAI. */
  LLM_BASE_URL: optional,
  LLM_API_KEY: optional,
  LLM_MODEL: optional,
  /** Spaces out model calls to stay inside a provider's limit. 0 means no limit. */
  LLM_MAX_PER_MINUTE: z.coerce.number().int().min(0).default(0),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  LLM_INPUT_PRICE_PER_M: z.coerce.number().min(0).default(0),
  LLM_OUTPUT_PRICE_PER_M: z.coerce.number().min(0).default(0),

  /** Weather for suggestions. Any service with Open-Meteo's response format. */
  WEATHER_URL: z.url().default('https://api.open-meteo.com/v1/forecast'),
  WEATHER_TTL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(10 * MINUTE),
  WEATHER_TIMEOUT_MS: z.coerce.number().int().positive().default(2500),
  /** Decides whether it is breakfast or dinner time. */
  TIME_ZONE: z.string().default('Asia/Kolkata').refine(isTimeZone, 'Use a name such as Asia/Kolkata.'),

  RATE_LIMIT_ENABLED: flag(true),
  /** Requests per minute, except sign-ins and admin keys, which are tries per ten minutes. */
  RATE_LIMIT_API: z.coerce.number().int().positive().default(600),
  RATE_LIMIT_ACCOUNTS: z.coerce.number().int().positive().default(120),
  RATE_LIMIT_CHAT: z.coerce.number().int().positive().default(30),
  RATE_LIMIT_MCP: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_SIGN_IN: z.coerce.number().int().positive().default(20),
  RATE_LIMIT_ADMIN: z.coerce.number().int().positive().default(10),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
}

export const config = parsed.data;

export const isProduction = config.NODE_ENV === 'production';

export const llmConfigured = Boolean(config.LLM_BASE_URL && config.LLM_API_KEY && config.LLM_MODEL);

export function firestoreConfigured(): boolean {
  return Boolean(
    config.FIREBASE_SERVICE_ACCOUNT_JSON ||
    (config.FIREBASE_PROJECT_ID && config.FIREBASE_CLIENT_EMAIL && config.FIREBASE_PRIVATE_KEY) ||
    (config.GOOGLE_APPLICATION_CREDENTIALS && fs.existsSync(config.GOOGLE_APPLICATION_CREDENTIALS)),
  );
}
