/**
 * Canonical allergens and the words people (and menus) use for them.
 * `ingredients` are foods that contain the allergen; `names` are the allergen itself.
 */
const ALLERGENS: Record<string, { names: string[]; ingredients: string[] }> = {
  peanut: { names: ['peanut', 'groundnut', 'moongfali', 'mungfali'], ingredients: [] },
  tree_nut: {
    names: ['tree nut', 'treenut'],
    ingredients: ['almond', 'cashew', 'walnut', 'pistachio', 'hazelnut', 'badam', 'kaju', 'pista', 'akhrot'],
  },
  dairy: {
    names: ['dairy', 'milk', 'lactose', 'doodh'],
    ingredients: ['paneer', 'cheese', 'butter', 'ghee', 'curd', 'dahi', 'cream', 'malai'],
  },
  gluten: { names: ['gluten', 'wheat', 'maida', 'atta'], ingredients: [] },
  soy: { names: ['soy', 'soya', 'soybean'], ingredients: ['tofu'] },
  egg: { names: ['egg', 'anda', 'ande'], ingredients: ['omelette'] },
  shellfish: {
    names: ['shellfish', 'crustacean'],
    ingredients: ['prawn', 'shrimp', 'crab', 'lobster', 'jhinga'],
  },
  fish: { names: ['fish', 'machli', 'machhi'], ingredients: ['surmai', 'pomfret'] },
};

/** Umbrella words that must block every allergen they could mean. */
const GROUPS: Record<string, string[]> = {
  nut: ['peanut', 'tree_nut'],
  seafood: ['shellfish', 'fish'],
};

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

/** Every single- or multi-word term that refers to an allergen, longest first. */
export const ALLERGEN_TERMS = [...byWord.keys()]
  .map((word) => word.replace(/_/g, ' '))
  .sort((a, b) => b.length - a.length);

export const isAllergenName = (word: string) => {
  const key = normaliseWord(word);
  return (
    key in GROUPS || Object.entries(ALLERGENS).some(([id, a]) => normaliseWord(id) === key || a.names.includes(key))
  );
};

/** Unknown words are kept as slugs so a dish name can still match them. */
export function canonicalAllergens(raw: string): string[] {
  const word = normaliseWord(raw);
  if (!word) return [];
  return byWord.get(word) ?? [word.replace(/ /g, '_')];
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
