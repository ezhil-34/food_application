import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../config.js';
import { DIETS, TIME_SLOTS } from '../types.js';

/** Editable data lives in REFERENCE_DIR. A mistake in it stops the server at start, not in the middle of an order. */
function load<T>(name: string, schema: z.ZodType<T>): T {
  const file = path.join(config.REFERENCE_DIR, name);
  const parsed = schema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error(`Invalid ${file}:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

const word = z
  .string()
  .regex(/^[a-z]+( [a-z]+)*$/, 'Use lower-case letters and single spaces, in the singular ("peanut").');

export const allergenSchema = z
  .object({
    allergens: z.record(
      z.string().regex(/^[a-z]+(_[a-z]+)*$/, 'Use lower-case letters and underscores.'),
      z.object({
        /** False when menus don't label it: diners can still pick it, and every preview says menus can't confirm it. */
        tracked: z.boolean(),
        /** Words for the allergen itself. */
        names: z.array(word).min(1),
        /** Foods that contain it. */
        ingredients: z.array(word),
      }),
    ),
    /** Umbrella words that must block every allergen they could mean. */
    groups: z.record(word, z.array(z.string()).min(1)),
  })
  .superRefine(({ allergens, groups }, context) => {
    for (const [name, ids] of Object.entries(groups)) {
      for (const id of ids.filter((candidate) => !(candidate in allergens))) {
        context.addIssue({ code: 'custom', path: ['groups', name], message: `"${id}" is not a listed allergen.` });
      }
    }
  });

export const { allergens: ALLERGENS, groups: ALLERGEN_GROUPS } = load('allergens.json', allergenSchema);

/** Other names people use for a city, in lower case. */
export const CITY_ALIASES = load('city-aliases.json', z.record(z.string().toLowerCase(), z.string()));

/** Example requests on the landing page. The answers are always looked up live. */
export const SHOWCASE = load(
  'showcase.json',
  z.array(
    z.object({
      says: z.string().min(1),
      diet: z.enum(DIETS),
      allergens: z.array(z.string()),
      city: z.string(),
      filters: z.strictObject({
        query: z.string().optional(),
        cuisine: z.string().optional(),
        quantity: z.number().int().positive().optional(),
        min_spice: z.number().optional(),
        max_spice: z.number().optional(),
        max_price: z.number().optional(),
        max_total: z.number().optional(),
      }),
    }),
  ),
);

/** Hindi script and number words that people order with, in the romanised form the planner reads. */
export const HINGLISH = load(
  'hinglish.json',
  z.object({ devanagari: z.record(z.string(), z.string()), numbers: z.record(z.string(), z.number().positive()) }),
);

const mood = z.object({
  cuisines: z.array(z.string()).min(1),
  spice: z.strictObject({ min_spice: z.number().optional(), max_spice: z.number().optional() }),
  reason: z.string(),
});

/** What to suggest at which time and in which weather. */
export const SUGGESTIONS = load(
  'suggestions.json',
  z.object({
    hot_from_c: z.number(),
    cool_up_to_c: z.number(),
    dishes: z.number().int().positive(),
    restaurants_per_cuisine: z.number().int().positive(),
    weather: z.object({ rainy: mood, hot: mood, cool: mood }),
    time: z.record(z.enum(TIME_SLOTS), mood.extend({ from_hour: z.number().int().min(0).max(23) })),
  }),
);

export const MENU = load(
  'menu.json',
  z.object({
    /** A dish with one of these in its name cannot be labelled vegetarian. */
    meat_words: z.array(word).min(1),
    /** Left out when someone asks for a meal. */
    sweet_cuisine: z.string(),
    /** Choices in the menu filters. */
    price_steps: z.array(z.number().positive()),
    minute_steps: z.array(z.number().positive()),
    chat_starters: z.array(z.string().min(1)),
  }),
);
