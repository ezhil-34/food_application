import { useState } from 'react';
import type { ProfileInput } from '../lib/api';
import { DIET_LABELS } from '../lib/format';
import { useAction } from '../lib/hooks';
import type { Diet, Meta, User } from '../lib/types';
import { Problem } from './ui';

interface FoodRules {
  /** Null until the person picks one. Nothing is assumed for them. */
  diet: Diet | null;
  allergens: string[];
  others: string;
  noAllergies: boolean;
}

const splitWords = (text: string) =>
  text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

/** Diet and allergies. Every way into the app asks for them with these fields. */
export function useFoodRules(meta: Meta, user?: User) {
  const known = new Set(meta.allergens.map(({ id }) => id));
  const [rules, setRules] = useState<FoodRules>({
    diet: user?.diet ?? null,
    allergens: user?.allergens.filter((id) => known.has(id)) ?? [],
    others: user?.allergens.filter((id) => !known.has(id)).join(', ') ?? '',
    noAllergies: Boolean(user?.allergens_confirmed && user.allergens.length === 0),
  });
  const change = (patch: Partial<FoodRules>) => setRules((current) => ({ ...current, ...patch }));

  /** Throws a message for the person when an answer is missing. */
  const read = (): Required<Pick<ProfileInput, 'diet' | 'allergens'>> => {
    const allergens = [...rules.allergens, ...splitWords(rules.others)];
    if (!rules.diet) throw new Error('Choose what you eat.');
    if (allergens.length === 0 && !rules.noAllergies) {
      throw new Error('Pick your allergies, or choose "No allergies".');
    }
    return { diet: rules.diet, allergens };
  };

  const fields = (
    <>
      <fieldset>
        <legend className="label mb-1.5">What do you eat?</legend>
        <div className="flex flex-wrap gap-2">
          {meta.diets.map((option) => (
            <label key={option} className="chip cursor-pointer">
              <input
                type="radio"
                name="diet"
                className="sr-only"
                checked={rules.diet === option}
                onChange={() => change({ diet: option })}
              />
              {DIET_LABELS[option]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label mb-1.5">What are you allergic to?</legend>
        <div className="flex flex-wrap gap-2">
          {meta.allergens.map(({ id, label }) => (
            <label key={id} className="chip cursor-pointer capitalize">
              <input
                type="checkbox"
                className="sr-only"
                checked={rules.allergens.includes(id)}
                onChange={({ target }) =>
                  change({
                    noAllergies: false,
                    allergens: target.checked
                      ? [...rules.allergens, id]
                      : rules.allergens.filter((allergen) => allergen !== id),
                  })
                }
              />
              {label}
            </label>
          ))}
          <label className="chip cursor-pointer">
            <input
              type="checkbox"
              className="sr-only"
              checked={rules.noAllergies}
              onChange={({ target }) =>
                change(target.checked ? { noAllergies: true, allergens: [], others: '' } : { noAllergies: false })
              }
            />
            No allergies
          </label>
        </div>
        <label className="mt-2.5 block">
          <input
            value={rules.others}
            onChange={({ target }) => change({ others: target.value, noAllergies: false })}
            className="field"
            placeholder="Anything else, separated by commas"
            aria-label="Other allergies"
            maxLength={200}
          />
          <span className="mt-1 block text-[0.95rem] text-ink-2">
            Menus may not list these, so check with the restaurant too.
          </span>
        </label>
      </fieldset>
    </>
  );
  return { fields, read };
}

interface Props {
  meta: Meta;
  user?: User;
  submitLabel: string;
  onSubmit: (rules: Pick<ProfileInput, 'diet' | 'allergens'>) => Promise<void>;
}

/** Just the food questions, for people who have no other details to fill in. */
export function FoodRulesForm({ meta, user, submitLabel, onSubmit }: Props) {
  const { fields, read } = useFoodRules(meta, user);
  const save = useAction(async () => onSubmit(read()));
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        void save.run();
      }}
    >
      {fields}
      {save.error && <Problem>{save.error}</Problem>}
      <button type="submit" className="btn btn-ink w-full text-lg" disabled={save.busy}>
        {submitLabel}
      </button>
    </form>
  );
}
