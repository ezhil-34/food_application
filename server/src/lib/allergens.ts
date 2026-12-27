import { ALLERGEN_GROUPS as GROUPS, ALLERGENS } from './reference.js';

const normaliseWord = (raw: string) =>
  raw
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .replace(/ (allergy|allergies)$/, '')
    .replace(/(?<=[a-z]{2})s$/, '');

const byWord = new Map<string, string[]>();
for (const [id, { names, ingredients }] of Object.entries(ALLERGENS)) {
  for (const word of [id, ...names, ...ingredients]) byWord.set(normaliseWord(word), [id]);
}
for (const [word, ids] of Object.entries(GROUPS)) byWord.set(word, ids);

export const KNOWN_ALLERGENS = Object.keys(ALLERGENS);

/** Allergens that menus give information about. */
export const isTracked = (id: string) => ALLERGENS[id]?.tracked ?? false;

/** Every single- or multi-word term that refers to an allergen, longest first. */
export const ALLERGEN_TERMS = [...byWord.keys()].sort((a, b) => b.length - a.length);

export const isAllergenName = (word: string) => {
  const key = normaliseWord(word);
  return (
    key in GROUPS || Object.entries(ALLERGENS).some(([id, a]) => normaliseWord(id) === key || a.names.includes(key))
  );
};

/** Words around an allergen that add nothing: "lactose intolerant", "dairy products", "soy sauce", "no nuts". */
const FILLER = new Set(
  (
    'a an and any all or of the my no not none nil nothing to with allergic allergy allergies intolerant intolerance ' +
    'sensitive sensitivity free product products item items food foods sauce'
  ).split(' '),
);

/**
 * Finds every known allergen in a phrase. What is left over is kept as a slug, so a dish
 * name can still match it and the preview can say that menus don't cover it.
 */
export function canonicalAllergens(raw: string): string[] {
  const phrase = normaliseWord(raw);
  const exact = byWord.get(phrase);
  if (exact) return exact;

  const found = new Set<string>();
  let rest = phrase;
  for (const term of ALLERGEN_TERMS) {
    const without = rest.replace(new RegExp(`\\b${term}(s|es)?\\b`, 'g'), ' ');
    if (without === rest) continue;
    byWord.get(term)!.forEach((id) => found.add(id));
    rest = without;
  }
  const unexplained = rest.split(/[^\p{L}\p{M}\p{N}]+/u).some((word) => word && !FILLER.has(word));
  return unexplained ? [...found, phrase.replace(/ /g, '_')] : [...found];
}

export const canonicalAllergenList = (raw: readonly string[]) => [...new Set(raw.flatMap(canonicalAllergens))];

const wordPattern = (word: string) => new RegExp(`\\b${word.replace(/[^a-z ]/g, '')}(s|es)?\\b`, 'i');

const namePatterns = Object.entries(ALLERGENS).map(([id, { names, ingredients }]) => ({
  id,
  patterns: [...names, ...ingredients].map(wordPattern),
}));

/** Labels can be incomplete ("Fish Fry" carries none), so the dish name counts as evidence too. */
export function dishAllergens(dish: { name: string; allergens: readonly string[] }): string[] {
  const inferred = namePatterns.filter(({ patterns }) => patterns.some((p) => p.test(dish.name))).map(({ id }) => id);
  return [...new Set([...canonicalAllergenList(dish.allergens), ...inferred])];
}

export const nameMentions = (dishName: string, allergenSlug: string) =>
  wordPattern(allergenSlug.replace(/_/g, ' ')).test(dishName);

export const allergenLabel = (id: string) => id.replace(/_/g, ' ');
