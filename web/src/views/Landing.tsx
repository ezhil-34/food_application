import { useEffect, useState } from 'react';
import { MatchboxLabel } from '../components/MatchboxLabel';
import { ProfileForm } from '../components/ProfileForm';
import { CopyButton, Dialog, Field, Problem, VegMark } from '../components/ui';
import { Wordmark } from '../components/Wordmark';
import { api } from '../lib/api';
import { DIET_LABELS, joinWords, plural, rupees } from '../lib/format';
import { useAction } from '../lib/hooks';
import type { DirectoryEntry, Meta, ShowcaseExample, User } from '../lib/types';

type Panel = 'signin' | 'signup' | 'partner' | null;

/** Real requests answered live by the server, so this page can never promise what search cannot do. */
function Examples({ examples }: { examples: ShowcaseExample[] }) {
  return (
    <ul className="space-y-14">
      {examples.map((example, index) => (
        <li
          key={example.says}
          className={`grid items-center gap-x-12 gap-y-5 md:grid-cols-2 ${index % 2 ? 'md:[&>*:first-child]:order-2' : ''}`}
        >
          <div className="space-y-3">
            <p
              lang={/[\u0900-\u097F]/.test(example.says) ? 'hi' : undefined}
              className="display text-[clamp(1.7rem,4vw,2.9rem)] leading-[1.08]"
            >
              “{example.says}”
            </p>
            <p className="text-lg text-ink-2">
              {DIET_LABELS[example.diet]}
              {example.allergens.length > 0 && `, no ${joinWords(example.allergens, 'or').replace(/_/g, ' ')}`}, in{' '}
              {example.city}
            </p>
          </div>
          <div className="grid grid-cols-[minmax(0,13rem)_1fr] items-center gap-5">
            <MatchboxLabel name={example.dish.restaurant_name} cuisine={example.dish.cuisine} className="w-full" />
            <div className="space-y-1">
              <p className="label flex items-start gap-2 text-lg leading-tight">
                <span className="mt-0.5">
                  <VegMark type={example.dish.veg_type} />
                </span>
                {example.quantity > 1 && `${example.quantity} × `}
                {example.dish.name}
              </p>
              <p>
                {rupees(example.total)} with delivery and tax, in {example.dish.eta_minutes} min.
              </p>
              {example.blocked.count > 0 && (
                <p className="text-ink-2">{plural(example.blocked.count, 'unsafe dish', 'unsafe dishes')} skipped.</p>
              )}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Credentials({ creating }: { creating?: boolean }) {
  return (
    <>
      <Field label="Email">
        <input name="email" type="email" required maxLength={200} autoComplete="email" className="field" />
      </Field>
      <Field label="Password" {...(creating ? { hint: 'At least 8 characters.' } : {})}>
        <input
          name="password"
          type="password"
          required
          minLength={creating ? 8 : 1}
          maxLength={200}
          autoComplete={creating ? 'new-password' : 'current-password'}
          className="field"
        />
      </Field>
    </>
  );
}

function SignIn({ onUser, onCreate }: { onUser: (user: User) => void; onCreate: () => void }) {
  const submit = useAction(async (form: FormData) =>
    onUser((await api.signIn(String(form.get('email')), String(form.get('password')))).user),
  );
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit.run(new FormData(event.currentTarget));
      }}
    >
      <Credentials />
      {submit.error && <Problem>{submit.error}</Problem>}
      <button type="submit" className="btn btn-ink w-full text-lg" disabled={submit.busy}>
        Sign in
      </button>
      <p>
        New here?{' '}
        <button type="button" className="underline underline-offset-4" onClick={onCreate}>
          Create an account
        </button>
      </p>
    </form>
  );
}

function PartnerSignUp({ onUser }: { onUser: (user: User) => void }) {
  const [restaurants, setRestaurants] = useState<DirectoryEntry[]>([]);
  useEffect(
    () =>
      void api.directory().then(
        (result) => setRestaurants(result.restaurants),
        () => {},
      ),
    [],
  );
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
      <Field label="Restaurant">
        <select name="restaurant" required className="field">
          {restaurants.map(({ id, name, city }) => (
            <option key={id} value={id}>
              {name}, {city}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Invite code" hint="Twiggy sends one to each restaurant.">
        <input name="code" required maxLength={80} autoComplete="off" className="field font-mono" />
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

const PROMISES = [
  {
    title: 'Your allergies are checked in code',
    body: 'Every add to cart runs the same check, whoever asks. A chatbot that gets it wrong is refused.',
  },
  {
    title: 'Nothing is ordered without your yes',
    body: 'You see the dishes, the address and the full total first. A yes works once, for that exact order, for five minutes.',
  },
  {
    title: 'Restaurants can’t talk to your assistant',
    body: 'Menu text that tries to give instructions is caught and hidden before any assistant reads it.',
  },
];

export function Landing({ meta, onUser }: { meta: Meta; onUser: (user: User) => void }) {
  const [panel, setPanel] = useState<Panel>(null);
  const [examples, setExamples] = useState<ShowcaseExample[]>([]);
  const [wall, setWall] = useState<Array<{ name: string; cuisine: string }>>([]);
  useEffect(() => {
    void api.showcase().then(
      (result) => {
        setExamples(result.examples);
        setWall(result.wall);
      },
      () => {},
    );
  }, []);
  const endpoint = `${window.location.origin}/mcp`;
  const demo = useAction(async (role: 'user' | 'partner') => onUser((await api.demo(role)).user));

  return (
    <>
      <header className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-4 sm:px-6">
        <Wordmark />
        <span className="mr-auto" />
        <button type="button" className="btn btn-sm" onClick={() => setPanel('signin')}>
          Sign in
        </button>
      </header>
      <main>
        <section className="overflow-hidden">
          <div className="mx-auto grid max-w-7xl items-center gap-x-12 gap-y-10 px-4 pb-16 pt-6 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:pt-10">
            <div className="space-y-6">
              <h1 className="display text-[clamp(2.9rem,7.6vw,6.1rem)]">Say what you feel like eating.</h1>
              <p className="max-w-[38ch] text-[1.3rem] leading-snug">
                Genie finds a dish that fits your diet, allergies and budget, shows you the bill, and orders when you
                say yes. Type it, speak it, or ask from Claude or Cursor.
              </p>
              <div className="flex flex-wrap gap-3">
                {meta.demo_enabled && (
                  <button
                    type="button"
                    className="btn btn-go min-h-13 px-6 text-xl"
                    disabled={demo.busy}
                    onClick={() => void demo.run('user')}
                  >
                    Try it now
                  </button>
                )}
                <button type="button" className="btn min-h-13 px-6 text-xl" onClick={() => setPanel('signup')}>
                  Create an account
                </button>
              </div>
              {demo.error && <Problem>{demo.error}</Problem>}
            </div>
            <div
              className="grid grid-cols-3 gap-2.5 sm:gap-3.5 lg:-mr-[max(9rem,calc((100vw-80rem)/2+6rem))] lg:rotate-3"
              aria-hidden
            >
              {wall.map((label) => (
                <MatchboxLabel key={label.name} {...label} className="w-full" />
              ))}
            </div>
          </div>
        </section>

        {examples.length > 0 && (
          <section className="border-y-2 border-ink bg-paper">
            <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
              <Examples examples={examples} />
              <p className="mt-12 text-ink-2">
                Looked up just now from {meta.restaurants} kitchens and {meta.dishes.toLocaleString('en-IN')} dishes in{' '}
                {joinWords(meta.cities)}.
              </p>
            </div>
          </section>
        )}

        <section className="mx-auto grid max-w-6xl gap-x-12 gap-y-8 px-4 py-16 sm:px-6 lg:grid-cols-2">
          <div className="space-y-4">
            <h2 className="display text-[clamp(2.2rem,5vw,3.6rem)]">Or ask from Claude, Cursor, anything with MCP.</h2>
            <p className="max-w-[46ch] text-lg">
              Twiggy is also an MCP server with {meta.tools.length} tools. Your assistant works on the same cart you see
              here, under the same rules.
            </p>
          </div>
          <div className="self-center">
            <div className="flex flex-wrap items-center gap-3 border-2 border-ink bg-paper px-4 py-3">
              <code className="mr-auto min-w-0 font-mono text-[0.95rem] [overflow-wrap:anywhere]">{endpoint}</code>
              <CopyButton text={endpoint} label="Copy address" />
            </div>
            <p className="mt-4 font-mono text-[0.9rem] leading-loose text-ink-2">
              {meta.tools.map(({ name }) => (
                <span key={name} className="mr-4 inline-block">
                  {name}
                </span>
              ))}
            </p>
          </div>
        </section>

        <section className="bg-ink text-paper">
          <div className="mx-auto grid max-w-6xl gap-x-12 gap-y-10 px-4 py-16 sm:px-6 lg:grid-cols-[1fr_1.6fr]">
            <h2 className="display text-[clamp(2.2rem,5vw,3.6rem)] text-marigold">Safe by code, not by promise.</h2>
            <dl className="space-y-7">
              {PROMISES.map(({ title, body }) => (
                <div key={title}>
                  <dt className="label text-xl">{title}</dt>
                  <dd className="mt-1 max-w-[56ch] text-lg text-paper/85">{body}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </main>
      <footer className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-8 sm:px-6">
        <p className="mr-auto">A demo service with sample restaurants. No real food is cooked.</p>
        {meta.demo_enabled && (
          <button type="button" className="underline underline-offset-4" onClick={() => void demo.run('partner')}>
            See the kitchen's side
          </button>
        )}
        {meta.partner_signup_enabled && (
          <button type="button" className="underline underline-offset-4" onClick={() => setPanel('partner')}>
            Restaurant sign-up
          </button>
        )}
      </footer>

      {panel === 'signin' && (
        <Dialog title="Sign in" onClose={() => setPanel(null)}>
          <SignIn onUser={onUser} onCreate={() => setPanel('signup')} />
        </Dialog>
      )}
      {panel === 'signup' && <SignUp meta={meta} onUser={onUser} onClose={() => setPanel(null)} />}
      {panel === 'partner' && (
        <Dialog title="Restaurant sign-up" onClose={() => setPanel(null)}>
          <PartnerSignUp onUser={onUser} />
        </Dialog>
      )}
    </>
  );
}

function SignUp({ meta, onUser, onClose }: { meta: Meta; onUser: (user: User) => void; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  return (
    <Dialog title="Create your account" onClose={onClose}>
      <ProfileForm
        meta={meta}
        submitLabel="Create account"
        onSubmit={async (profile) => onUser((await api.signUp({ ...profile, email, password })).user)}
      >
        <Field label="Email">
          <input
            type="email"
            required
            maxLength={200}
            autoComplete="email"
            className="field"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <Field label="Password" hint="At least 8 characters.">
          <input
            type="password"
            required
            minLength={8}
            maxLength={200}
            autoComplete="new-password"
            className="field"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
      </ProfileForm>
    </Dialog>
  );
}
