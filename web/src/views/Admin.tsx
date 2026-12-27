import { useEffect, useState } from 'react';
import { CopyButton, Field, Problem } from '../components/ui';
import { Wordmark } from '../components/Wordmark';
import { api } from '../lib/api';
import { dateOf } from '../lib/format';
import { useAction } from '../lib/hooks';
import type { AdminOverview, PartnerInvite } from '../lib/types';

const STATUS: Record<PartnerInvite['status'], string> = { active: 'Not used yet', used: 'Used', expired: 'Expired' };

interface Created {
  code: string;
  invite: PartnerInvite;
}

/** The part after # stays in the browser, so the code never reaches a server log. */
const linkFor = ({ code, invite }: Created) =>
  `${window.location.origin}/restaurant#${new URLSearchParams({ restaurant: invite.restaurant_id, invite: code })}`;

function Console({ adminKey, first }: { adminKey: string; first: AdminOverview }) {
  const [overview, setOverview] = useState(first);
  const [created, setCreated] = useState<Created | null>(null);
  const refresh = async () => setOverview(await api.admin.overview(adminKey));
  const create = useAction(async (restaurantId: string) => {
    setCreated(await api.admin.invite(adminKey, restaurantId));
    await refresh();
  });
  const revoke = useAction(async (id: string) => {
    await api.admin.revoke(adminKey, id);
    if (created?.invite.id === id) setCreated(null);
    await refresh();
  });
  return (
    <div className="space-y-8">
      <form
        className="frame space-y-4 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void create.run(String(new FormData(event.currentTarget).get('restaurant')));
        }}
      >
        <Field label="Restaurant" hint="Each code works once and only for this restaurant.">
          <select name="restaurant" required defaultValue="" className="field">
            <option value="" disabled>
              Choose one
            </option>
            {overview.restaurants.map(({ id, name, city, has_partner }) => (
              <option key={id} value={id}>
                {name}, {city}
                {has_partner ? ' (has an account)' : ''}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className="btn btn-ink" disabled={create.busy}>
          Make an invite
        </button>
        {create.error && <Problem>{create.error}</Problem>}
      </form>
      {created && (
        <section role="status" className="space-y-3 border-2 border-ink bg-marigold p-5">
          <h2 className="label text-lg">Invite for {created.invite.restaurant_name}</h2>
          <p>Send this only to the restaurant. It is shown once and works until {dateOf(created.invite.expires_at)}.</p>
          <code className="block bg-paper px-3 py-2 font-mono text-[0.9rem] [overflow-wrap:anywhere]">
            {created.code}
          </code>
          <div className="flex flex-wrap gap-2">
            <CopyButton text={linkFor(created)} label="Copy sign-up link" />
            <CopyButton text={created.code} label="Copy code" />
          </div>
        </section>
      )}
      <section>
        <h2 className="label mb-2 text-lg">Invites</h2>
        {revoke.error && <Problem>{revoke.error}</Problem>}
        {overview.invites.length === 0 && <p className="text-ink-2">None yet.</p>}
        <ul className="divide-y-2 divide-line border-y-2 border-line empty:hidden">
          {overview.invites.map((invite) => (
            <li key={invite.id} className="flex flex-wrap items-center gap-x-5 gap-y-1 py-3">
              <span className="min-w-0 grow basis-56">
                <span className="label">
                  {invite.restaurant_name}, {invite.city}
                </span>
                <span className="block text-ink-2">
                  Ends in {invite.hint}. {STATUS[invite.status]}
                  {invite.status === 'active' && `, valid until ${dateOf(invite.expires_at)}`}
                  {invite.used_at && ` ${dateOf(invite.used_at)}`}
                </span>
              </span>
              {invite.status !== 'used' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={revoke.busy}
                  onClick={() => void revoke.run(invite.id)}
                >
                  {invite.status === 'active' ? 'Revoke' : 'Remove'}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** For whoever runs Twiggy, at /admin. The key lives in this page's memory and is gone on reload. */
export function Admin() {
  const [session, setSession] = useState<{ key: string; overview: AdminOverview } | null>(null);
  const open = useAction(async (key: string) => setSession({ key, overview: await api.admin.overview(key) }));
  useEffect(() => {
    document.title = 'Admin, Twiggy';
  }, []);
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-6">
      <Wordmark />
      <h1 className="display text-[clamp(2rem,6vw,3.2rem)]">Restaurant invites</h1>
      {session ? (
        <Console adminKey={session.key} first={session.overview} />
      ) : (
        <form
          className="frame space-y-4 p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void open.run(String(new FormData(event.currentTarget).get('key')).trim());
          }}
        >
          <Field label="Admin key" hint="The ADMIN_KEY set on your server.">
            <input name="key" type="password" required autoComplete="off" className="field font-mono" />
          </Field>
          {open.error && <Problem>{open.error}</Problem>}
          <button type="submit" className="btn btn-ink" disabled={open.busy}>
            Open
          </button>
        </form>
      )}
    </main>
  );
}
