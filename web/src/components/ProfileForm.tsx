import { LocateFixed } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { ProfileInput } from '../lib/api';
import { DIET_LABELS } from '../lib/format';
import { useAction } from '../lib/hooks';
import type { Diet, Meta, User } from '../lib/types';
import { Field, Problem } from './ui';

const locate = () =>
  new Promise<GeolocationPosition>((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 8000 }),
  );

interface Props {
  meta: Meta;
  user?: User;
  submitLabel: string;
  onSubmit: (profile: ProfileInput) => Promise<void>;
  children?: ReactNode;
}

/** Everything the guardrails need to know about a person. */
export function ProfileForm({ meta, user, submitLabel, onSubmit, children }: Props) {
  const known = new Set(meta.allergens.map(({ id }) => id));
  const [diet, setDiet] = useState<Diet>(user?.diet ?? 'veg');
  const [allergens, setAllergens] = useState<string[]>(user?.allergens.filter((id) => known.has(id)) ?? []);
  const [others, setOthers] = useState(user?.allergens.filter((id) => !known.has(id)).join(', ') ?? '');
  const [location, setLocation] = useState<ProfileInput['location']>();
  const find = useAction(async () => {
    const { coords } = await locate().catch(() => {
      throw new Error("Your browser didn't share a location. Type the address instead.");
    });
    setLocation({ lat: coords.latitude, lng: coords.longitude });
  });
  const save = useAction(async (form: FormData) => {
    const text = (name: string) => String(form.get(name) ?? '').trim();
    await onSubmit({
      name: text('name'),
      city: text('city'),
      ...(text('address') ? { address: text('address') } : {}),
      ...(location ? { location } : {}),
      diet,
      allergens: [
        ...allergens,
        ...others
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      ],
      budget: Number(text('budget')),
    });
  });

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        void save.run(new FormData(event.currentTarget));
      }}
    >
      <Field label="Name">
        <input name="name" required maxLength={60} defaultValue={user?.name} autoComplete="name" className="field" />
      </Field>
      {children}
      <fieldset>
        <legend className="label mb-1.5">What do you eat?</legend>
        <div className="flex flex-wrap gap-2">
          {meta.diets.map((option) => (
            <label key={option} className="chip cursor-pointer">
              <input
                type="radio"
                name="diet"
                className="sr-only"
                checked={diet === option}
                onChange={() => setDiet(option)}
              />
              {DIET_LABELS[option]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label mb-1.5">Allergies</legend>
        <div className="flex flex-wrap gap-2">
          {meta.allergens.map(({ id, label }) => (
            <label key={id} className="chip cursor-pointer capitalize">
              <input
                type="checkbox"
                className="sr-only"
                checked={allergens.includes(id)}
                onChange={({ target }) =>
                  setAllergens((current) => (target.checked ? [...current, id] : current.filter((item) => item !== id)))
                }
              />
              {label}
            </label>
          ))}
        </div>
        <input
          value={others}
          onChange={(event) => setOthers(event.target.value)}
          className="field mt-2.5"
          placeholder="Anything else, separated by commas"
          aria-label="Other allergies"
          maxLength={200}
        />
      </fieldset>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="City">
          <select name="city" defaultValue={user?.city} className="field">
            {meta.cities.map((city) => (
              <option key={city}>{city}</option>
            ))}
          </select>
        </Field>
        <Field label="Usual budget per order (₹)">
          <input
            name="budget"
            type="number"
            required
            min={50}
            max={100000}
            step={10}
            defaultValue={user?.budget ?? meta.default_budget}
            className="field"
          />
        </Field>
      </div>
      <div>
        <Field label="Delivery address">
          <input
            name="address"
            maxLength={200}
            minLength={3}
            defaultValue={user?.address}
            autoComplete="street-address"
            className="field"
            placeholder="Flat, street, landmark"
          />
        </Field>
        <button
          type="button"
          className="mt-2 inline-flex items-center gap-1.5 underline underline-offset-4"
          onClick={() => void find.run()}
          disabled={find.busy}
        >
          <LocateFixed size={16} aria-hidden />
          {location
            ? 'Using your location for delivery times'
            : find.busy
              ? 'Finding you…'
              : 'Use my location for delivery times'}
        </button>
        {find.error && (
          <p role="alert" className="mt-1 text-chilli">
            {find.error}
          </p>
        )}
      </div>
      {save.error && <Problem>{save.error}</Problem>}
      <button type="submit" className="btn btn-ink w-full text-lg" disabled={save.busy}>
        {submitLabel}
      </button>
    </form>
  );
}
