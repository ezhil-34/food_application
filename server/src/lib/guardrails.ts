import { allergenLabel, dishAllergens, KNOWN_ALLERGENS, nameMentions } from './allergens.js';
import type { Diet, DinerProfile, Dish } from '../types.js';

export type SafetyCode = 'DIET_VIOLATION' | 'ALLERGEN_VIOLATION';

export type SafetyVerdict = { safe: true } | { safe: false; code: SafetyCode; reason: string };

type Eater = Pick<DinerProfile, 'diet' | 'allergens'>;

const DIET_RULES: Record<Diet, { label: string; allows: (dish: Dish) => boolean }> = {
  jain: { label: 'Jain', allows: (dish) => dish.veg_type === 'veg' && dish.jain_friendly },
  veg: { label: 'vegetarian', allows: (dish) => dish.veg_type === 'veg' },
  eggetarian: { label: 'eggetarian', allows: (dish) => dish.veg_type !== 'nonveg' },
  nonveg: { label: 'non-vegetarian', allows: () => true },
};

const CONTENT: Record<Dish['veg_type'], string> = {
  veg: 'is not Jain-friendly',
  egg: 'contains egg',
  nonveg: 'is non-vegetarian',
};

export const dietLabel = (diet: Diet) => DIET_RULES[diet].label;

const conflictsWith = (dish: Dish, eater: Eater) => {
  const present = new Set(dishAllergens(dish));
  return eater.allergens.filter((id) => present.has(id) || nameMentions(dish.name, id));
};

/** The single place that decides whether a dish may reach a person's cart. */
export function checkDish(dish: Dish, eater: Eater): SafetyVerdict {
  const rule = DIET_RULES[eater.diet];
  if (!rule.allows(dish)) {
    return {
      safe: false,
      code: 'DIET_VIOLATION',
      reason: `${dish.name} ${CONTENT[dish.veg_type]}, which breaks your ${rule.label} diet.`,
    };
  }

  const conflicts = conflictsWith(dish, eater);
  if (conflicts.length > 0) {
    return {
      safe: false,
      code: 'ALLERGEN_VIOLATION',
      reason: `${dish.name} contains ${conflicts.map(allergenLabel).join(' and ')}, which you avoid.`,
    };
  }
  return { safe: true };
}

/** Why a group of dishes was ruled out: the shared cause when there is one, else a few examples. */
export function explainBlocked(dishes: Dish[], eater: Eater, examples: number): string[] {
  const shared = eater.allergens.find((id) => dishes.every((dish) => conflictsWith(dish, eater).includes(id)));
  if (shared && dishes.length > 1) {
    return [`Every matching dish contains ${allergenLabel(shared)}, which you avoid.`];
  }
  const reasons = dishes.map((dish) => checkDish(dish, eater)).map((verdict) => (verdict.safe ? '' : verdict.reason));
  return [...new Set(reasons.filter(Boolean))].slice(0, examples);
}

/** Allergens we have no menu data for. Callers must say so instead of implying a dish is safe. */
export const untrackedAllergens = (allergens: readonly string[]) =>
  allergens.filter((id) => !KNOWN_ALLERGENS.includes(id));

/** Diets ordered from least to most restrictive; used when a message narrows the saved profile. */
const STRICTNESS: Diet[] = ['nonveg', 'eggetarian', 'veg', 'jain'];

export const stricterDiet = (a: Diet, b: Diet): Diet => (STRICTNESS.indexOf(a) >= STRICTNESS.indexOf(b) ? a : b);
