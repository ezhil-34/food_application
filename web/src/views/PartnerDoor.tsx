import { useEffect, useState } from 'react';
import { Credentials, SignIn } from '../components/Credentials';
import { Field, Problem } from '../components/ui';
import { Wordmark } from '../components/Wordmark';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import type { DirectoryEntry, Meta, User } from '../lib/types';

/** An invite link carries the restaurant and the code after the #. */
const readInvite = () => {
  const params = new URLSearchParams(window.location.hash.slice(1));
  return { restaurant: params.get('restaurant') ?? '', code: params.get('invite') ?? '' };
};

function SignUp({ onUser }: { onUser: (user: User) => void }) {
  const [invited] = useState(readInvite);
  const [restaurants, setRestaurants] = useState<DirectoryEntry[]>([]);
  const load = useAction(async () => setRestaurants((await api.directory()).restaurants));
  useEffect(() => void load.run(), [load.run]);
  const submit = useAction(async (form: FormData) => {
    const text = (name: string) => String(form.get(name)).trim();
    const partner = { restaurant_id: text('restaurant'), invite_code: text('code') };
    onUser((await api.signUp({ name: text('name'), email: text('email'), password: text('password'), partner })).user);
  });
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit.run(new FormData(event.currentTarget));
      }}
    >
      {load.error && <Problem onRetry={() => void load.run()}>{load.error}</Problem>}
      <Field label="Restaurant">
        <select name="restaurant" required defaultValue={invited.restaurant} key={restaurants.length} className="field">
          <option value="" disabled>
            Choose yours
          </option>
          {restaurants.map(({ id, name, city }) => (
            <option key={id} value={id}>
              {name}, {city}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Invite code" hint="Twiggy sends one to each restaurant.">
        <input
          name="code"
          required
          maxLength={80}
          defaultValue={invited.code}
          autoComplete="off"
          className="field font-mono"
        />
      </Field>
      <Field label="Your name">
        <input name="name" required maxLength={60} autoComplete="name" className="field" />
      </Field>
      <Credentials creating />
      {submit.error && <Problem>{submit.error}</Problem>}
      <button type="submit" className="btn btn-ink w-full text-lg" disabled={submit.busy}>
        Open my kitchen
      </button>
    </form>
  );
}

/** The restaurants' own way in, at /restaurant. Customers sign in on the home page. */
export function PartnerDoor({
  meta,
  onUser,
  go,
}: {
  meta: Meta;
  onUser: (user: User) => void;
  go: (p: string) => void;
}) {
  const [joining, setJoining] = useState(() => Boolean(readInvite().code));
  const demo = useAction(async () => onUser((await api.demo('partner')).user));
  useEffect(() => {
    document.title = 'Restaurant sign-in, Twiggy';
  }, []);
  return (
    <>
      <header className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-4 sm:px-6">
        <Wordmark />
        <span className="mr-auto" />
        <button type="button" className="btn btn-sm" onClick={() => go('/')}>
          I want to order food
        </button>
      </header>
      <main className="mx-auto grid max-w-6xl items-start gap-x-14 gap-y-8 px-4 pb-16 pt-6 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:pt-12">
        <div className="space-y-5">
          <h1 className="display text-[clamp(2.4rem,6vw,4.6rem)]">Run your kitchen from one screen.</h1>
          <p className="max-w-[40ch] text-[1.2rem] leading-snug">
            Accept orders, keep the menu right and answer customers while you cook.
          </p>
          {meta.demo_enabled && (
            <button type="button" className="btn" disabled={demo.busy} onClick={() => void demo.run()}>
              Try a demo kitchen
            </button>
          )}
          {demo.error && <Problem>{demo.error}</Problem>}
        </div>
        <section className="frame space-y-5 p-6">
          <h2 className="display pt-1 text-2xl">{joining ? 'Restaurant sign-up' : 'Restaurant sign-in'}</h2>
          {joining ? <SignUp onUser={onUser} /> : <SignIn role="partner" onUser={onUser} />}
          <p>
            {joining ? 'Already signed up?' : 'First time here?'}{' '}
            <button type="button" className="underline underline-offset-4" onClick={() => setJoining(!joining)}>
              {joining ? 'Sign in' : 'Sign up with your invite code'}
            </button>
          </p>
        </section>
      </main>
    </>
  );
}
