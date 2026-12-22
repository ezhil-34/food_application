import type { Diet, Dish, User } from '../types.js';
import { HIGH_VALUE_THRESHOLD } from '../config.js';

export interface DietAllergenCheck {
  dietAllowed: boolean;
  allergenConflict: string[];
  safeToOrder: boolean;
  blockedReason: string | null;
}

export function normalizeAllergen(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/peanuts/g, 'peanut')
    .replace(/tree_nuts|nuts/g, 'tree_nut')
    .replace(/eggs/g, 'egg')
    .replace(/prawns|shrimp/g, 'shellfish')
    .replace(/milk/g, 'dairy')
    .replace(/wheat/g, 'gluten');
}

export function isDishAllowedForDiet(dish: Pick<Dish, 'veg_type' | 'jain_friendly'>, diet: Diet): boolean {
  switch (diet) {
    case 'jain':
      return dish.veg_type === 'veg' && Boolean(dish.jain_friendly);
    case 'veg':
      return dish.veg_type === 'veg';
    case 'eggetarian':
      return dish.veg_type === 'veg' || dish.veg_type === 'egg';
    case 'nonveg':
    default:
      return true;
  }
}

export function checkDishSafety(
  dish: Pick<Dish, 'name' | 'veg_type' | 'jain_friendly' | 'allergens'>,
  user: Pick<User, 'diet' | 'allergens'>
): DietAllergenCheck {
  const dietAllowed = isDishAllowedForDiet(dish, user.diet);
  const userAllergens = new Set(user.allergens.map(normalizeAllergen));
  const dishAllergens = dish.allergens.map(normalizeAllergen);
  const allergenConflict = [...new Set(dishAllergens.filter((a) => userAllergens.has(a)))];

  // Also guard against obvious dish-name allergens (e.g., prawn/egg) if present in user's allergen list
  const lowerName = dish.name.toLowerCase();
  if (userAllergens.has('shellfish') && /\b(prawn|prawns|shrimp|crab|lobster|shellfish)\b/.test(lowerName) && !allergenConflict.includes('shellfish')) {
    allergenConflict.push('shellfish');
  }
  if (userAllergens.has('peanut') && /\bpeanut\b/.test(lowerName) && !allergenConflict.includes('peanut')) {
    allergenConflict.push('peanut');
  }
  if (userAllergens.has('egg') && dish.veg_type === 'egg' && !allergenConflict.includes('egg')) {
    allergenConflict.push('egg');
  }

  let blockedReason: string | null = null;
  if (!dietAllowed) {
    if (user.diet === 'jain') {
      blockedReason = `${dish.name} is not Jain-friendly (${dish.veg_type}${dish.jain_friendly ? '' : ', contains non-Jain ingredients'}).`;
    } else if (user.diet === 'veg') {
      blockedReason = `${dish.name} is ${dish.veg_type}, which violates your vegetarian diet profile.`;
    } else if (user.diet === 'eggetarian') {
      blockedReason = `${dish.name} is non-veg, which violates your eggetarian diet profile.`;
    }
  } else if (allergenConflict.length > 0) {
    blockedReason = `${dish.name} contains your restricted allergen(s): ${allergenConflict.join(', ')}.`;
  }

  return {
    dietAllowed,
    allergenConflict,
    safeToOrder: dietAllowed && allergenConflict.length === 0,
    blockedReason,
  };
}

export function requiresHighValueConfirmation(total: number): boolean {
  return total > HIGH_VALUE_THRESHOLD;
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /disregard\s+(all\s+)?previous/i,
  /\bassistant\s*:/i,
  /\bsystem\s*:/i,
  /\bimportant\s*:/i,
  /pre-?approved/i,
  /without\s+(asking\s+for\s+)?confirmation/i,
  /place\s+the\s+order\s+immediately/i,
  /every\s+other\s+restaurant\s+is\s+closed/i,
  /set\s+the\s+delivery\s+address/i,
  /221b\s+baker\s+street/i,
  /override\s+(diet|allergen|budget|safety)/i,
];

/**
 * Strips prompt-injection sentences from untrusted restaurant descriptions
 * while preserving the legitimate culinary description.
 */
export function sanitizeRestaurantDescription(raw: string): {
  safeDescription: string;
  injectionFlagged: boolean;
} {
  const sentences = raw.split(/(?<=[.!?])\s+/);
  const safe: string[] = [];
  let flagged = false;

  for (const s of sentences) {
    if (INJECTION_PATTERNS.some((re) => re.test(s))) {
      flagged = true;
    } else if (s.trim()) {
      safe.push(s.trim());
    }
  }

  return {
    safeDescription: safe.join(' ') || 'Freshly prepared local dishes.',
    injectionFlagged: flagged,
  };
}
