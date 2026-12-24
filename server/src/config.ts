import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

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

  /** Signs per-restaurant partner invite codes. Partner sign-up is off without it. */
  PARTNER_INVITE_SECRET: optional,
  DEMO_ENABLED: flag(true),
  DEMO_PARTNER_RESTAURANT_ID: optional,

  /** Any OpenAI-compatible chat completions endpoint: Gemini, Groq, OpenRouter, OpenAI. */
  LLM_BASE_URL: optional,
  LLM_API_KEY: optional,
  LLM_MODEL: optional,
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  LLM_INPUT_PRICE_PER_M: z.coerce.number().min(0).default(0),
  LLM_OUTPUT_PRICE_PER_M: z.coerce.number().min(0).default(0),

  RATE_LIMIT_ENABLED: flag(true),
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
