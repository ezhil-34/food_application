import { z } from 'zod';
import { config } from '../config.js';
import { DIETS, LLM_PROVIDERS, ROLES, type Diet } from '../types.js';

const DIET_ALIASES: Record<string, Diet> = {
  vegetarian: 'veg',
  'non-veg': 'nonveg',
  'non veg': 'nonveg',
  non_veg: 'nonveg',
  'non-vegetarian': 'nonveg',
  egg: 'eggetarian',
};

const diet = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  const key = value.trim().toLowerCase();
  return DIET_ALIASES[key] ?? key;
}, z.enum(DIETS));

const allergens = z.array(z.string().trim().min(1).max(40)).max(20);
const budget = z.coerce.number().positive().max(100_000);
const city = z.string().trim().min(1).max(40);

export const profileFields = {
  name: z.string().trim().min(1).max(60),
  city,
  address: z.string().trim().min(3).max(200),
  location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
  diet,
  allergens,
  budget,
};

export const profilePatch = z.object(profileFields).partial();

/** Contract endpoint: missing or null fields fall back to defaults instead of failing. */
export const evalProfile = z.preprocess(
  (value) =>
    value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).filter(([, field]) => field !== null && field !== ''))
      : (value ?? {}),
  z.object({ ...profileFields, address: z.string().trim().max(200) }).partial(),
);

const password = z.string().min(8, 'Use at least 8 characters.').max(200);

export const signUp = z.object({
  email: z.email().max(200),
  password,
  ...profilePatch.shape,
  name: profileFields.name,
  partner: z.object({ restaurant_id: z.string().max(20), invite_code: z.string().max(80) }).optional(),
});

export const signIn = z.object({
  email: z.email().max(200),
  password: z.string().min(1).max(200),
  role: z.enum(ROLES).optional(),
});

/** A demo diner says what they can't eat, like everyone else. */
export const demo = z.object({
  role: z.enum(ROLES).default('user'),
  diet: profileFields.diet.optional(),
  allergens: profileFields.allergens.optional(),
});

/** People type "123 456" or "123-456". */
export const deliveryCode = z
  .string()
  .max(20)
  .transform((value) => value.replace(/[\s-]/g, ''))
  .refine(
    (value) => new RegExp(`^\\d{${config.DELIVERY_CODE_LENGTH}}$`).test(value),
    `The code has ${config.DELIVERY_CODE_LENGTH} digits.`,
  );

export const id = z.string().trim().min(1).max(80);
export const messageText = z.string().trim().min(1).max(1000);

export const llmConfig = z.object({
  provider: z.enum(LLM_PROVIDERS),
  apiKey: z.string().trim().min(1).max(300),
  model: z.string().trim().max(120).optional(),
  baseUrl: z.string().trim().max(300).optional(),
});
