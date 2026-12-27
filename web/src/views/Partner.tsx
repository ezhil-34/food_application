import { useEffect, useRef, useState } from 'react';
import { CodeForm } from '../components/CodeForm';
import { KitchenChat } from '../components/KitchenChat';
import { MatchboxLabel } from '../components/MatchboxLabel';
import { ThreadList } from '../components/ThreadList';
import { Wordmark } from '../components/Wordmark';
import { CopyButton, Field, Problem, Spinner, VegMark } from '../components/ui';
import { api } from '../lib/api';
import { isActive, plural, rupees, STAGES, STATUS_LABELS, timeOf } from '../lib/format';
import { useAction } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { Order, PartnerDashboard, VegType } from '../lib/types';

const NEXT_ACTION: Partial<Record<Order['status'], string>> = {
  PLACED: 'Accept',
  ACCEPTED: 'Start cooking',
  PREPARING: 'Hand to rider',
};

/** The food is with the rider. The customer's code finishes the order. */
function Handover({ order }: { order: Order }) {
  const { meta, upsertOrder } = useSession();
  const [link, setLink] = useState<string | null>(null);
  const [failing, setFailing] = useState(false);
  const share = useAction(async () =>
    setLink(`${window.location.origin}/d/${(await api.partner.riderToken(order.id)).token}`),
  );
  useEffect(() => void share.run(), [share.run]);
  const fail = useAction(async (reason: string) =>
    upsertOrder((await api.partner.undelivered(order.id, reason)).order),
  );
  return (
    <div className="space-y-3 pt-1 font-sans">
      <CodeForm
        digits={meta.delivery_code_length}
        onSubmit={async (code) => upsertOrder((await api.partner.handOver(order.id, code)).order)}
      />
      <div className="flex flex-wrap items-center gap-2">
        {link && <CopyButton text={link} label="Copy rider's link" />}
        <button type="button" className="underline underline-offset-4" onClick={() => setFailing(!failing)}>
          {failing ? 'Go back' : "Couldn't deliver"}
        </button>
      </div>
      {share.error && <Problem onRetry={() => void share.run()}>{share.error}</Problem>}
      {failing && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void fail.run(String(new FormData(event.currentTarget).get('reason')));
          }}
        >
          <Field label="What happened?" hint="The customer sees this. The order is cancelled.">
            <input name="reason" required minLength={3} maxLength={200} className="field" />
          </Field>
          <button type="submit" className="btn btn-go btn-sm" disabled={fail.busy}>
            Cancel the order
          </button>
          {fail.error && <Problem>{fail.error}</Problem>}
        </form>
      )}
    </div>
  );
}

function OrderSlip({ order, onMessage }: { order: Order; onMessage: () => void }) {
  const { upsertOrder } = useSession();
  const next = STAGES[STAGES.indexOf(order.status) + 1];
  const advance = useAction(async () => upsertOrder((await api.partner.moveOrder(order.id, next!)).order));
  return (
    <li className="ticket animate-print space-y-2 px-5">
      <div className="flex justify-between gap-3 font-sans">
        <h3 className="label text-base">{order.user_name}</h3>
        <span>{timeOf(order.created_at)}</span>
      </div>
      <ul>
        {order.items.map((item) => (
          <li key={item.dish_id}>
            {item.quantity} × {item.name}
          </li>
        ))}
      </ul>
      <hr className="tear" />
      <p className="flex justify-between">
        <span>{STATUS_LABELS[order.status]}</span>
        <span>{rupees(order.total)}</span>
      </p>
      {order.status === 'OUT_FOR_DELIVERY' && <Handover order={order} />}
      <div className="flex gap-2 pt-1 font-sans">
        {NEXT_ACTION[order.status] && (
          <button
            type="button"
            className="btn btn-ink btn-sm grow"
            disabled={advance.busy}
            onClick={() => void advance.run()}
          >
            {NEXT_ACTION[order.status]}
          </button>
        )}
        <button type="button" className="btn btn-sm" onClick={onMessage}>
          Message
        </button>
      </div>
      {advance.error && <Problem>{advance.error}</Problem>}
    </li>
  );
}

const VEG_OPTIONS: Array<{ value: VegType; label: string }> = [
  { value: 'veg', label: 'Vegetarian' },
  { value: 'egg', label: 'Contains egg' },
  { value: 'nonveg', label: 'Non-vegetarian' },
];

function AddDish({ onAdded }: { onAdded: () => void }) {
  const { meta } = useSession();
  const add = useAction(async (form: HTMLFormElement) => {
    const data = new FormData(form);
    await api.partner.addDish({
      name: String(data.get('name')),
      veg_type: data.get('veg_type') as VegType,
      jain_friendly: data.has('jain'),
      spice_level: Number(data.get('spice')),
      allergens: data.getAll('allergens').map(String),
      price: Number(data.get('price')),
      prep_minutes: Number(data.get('prep')),
    });
    form.reset();
    onAdded();
  });
  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        void add.run(event.currentTarget);
      }}
    >
      <Field label="Dish name">
        <input name="name" required minLength={2} maxLength={60} className="field" />
      </Field>
      <Field label="Type">
        <select name="veg_type" className="field">
          {VEG_OPTIONS.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Price (₹)">
        <input name="price" type="number" required min={10} max={10000} className="field" />
      </Field>
      <Field label="Minutes to cook">
        <input name="prep" type="number" required min={5} max={120} defaultValue={20} className="field" />
      </Field>
      <Field label="Spice, 0 to 5">
        <input name="spice" type="number" required min={0} max={5} defaultValue={1} className="field" />
      </Field>
      <label className="flex items-center gap-2 self-end pb-2">
        <input type="checkbox" name="jain" className="size-5 accent-ink" /> Jain-friendly
      </label>
      <fieldset className="sm:col-span-2">
        <legend className="label mb-1.5">Contains</legend>
        <div className="flex flex-wrap gap-2">
          {meta.allergens.map(({ id, label }) => (
            <label key={id} className="chip cursor-pointer capitalize">
              <input type="checkbox" name="allergens" value={id} className="sr-only" />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      {add.error && (
        <div className="sm:col-span-2">
          <Problem>{add.error}</Problem>
        </div>
      )}
      <button type="submit" className="btn btn-ink sm:col-span-2" disabled={add.busy}>
        Add to menu
      </button>
    </form>
  );
}

/** The kitchen's side: live orders, messages and the menu for one restaurant. */
export function Partner() {
  const { user, orders, threads, upsertOrder, signOut } = useSession();
  const [board, setBoard] = useState<PartnerDashboard | null>(null);
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null);
  const messages = useRef<HTMLElement>(null);
  const load = useAction(async () => {
    const dashboard = await api.partner.dashboard();
    setBoard(dashboard);
    dashboard.orders.forEach(upsertOrder);
  });
  useEffect(() => void load.run(), [load.run]);
  const toggle = useAction(async () => {
    await api.partner.setOpen(!board!.restaurant.is_open);
    await load.run();
  });

  if (!board)
    return (
      <main className="p-6">
        {load.error ? (
          <Problem onRetry={() => void load.run()}>{load.error}</Problem>
        ) : (
          <Spinner label="Opening the kitchen" />
        )}
      </main>
    );
  const { restaurant, dishes, read_only } = board;
  const open = orders.filter(({ status }) => isActive(status));
  const delivered = orders.filter(({ status }) => status === 'DELIVERED');

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-4 py-6">
      <header className="flex flex-wrap items-center gap-3">
        <Wordmark />
        <span className="mr-auto" />
        <button type="button" className="btn btn-sm" onClick={() => void signOut()}>
          Sign out
        </button>
      </header>
      <section className="grid items-center gap-6 sm:grid-cols-[15rem_1fr]">
        <MatchboxLabel
          name={restaurant.name}
          cuisine={restaurant.cuisine}
          closed={!restaurant.is_open}
          className="w-full max-w-60"
        />
        <div className="space-y-3">
          <h1 className="display text-[clamp(2rem,5vw,3.4rem)]">{restaurant.name}</h1>
          <p>
            {plural(open.length, 'open order')}, {plural(delivered.length, 'delivered', 'delivered')}.{' '}
            {plural(dishes.length, 'dish', 'dishes')} on the menu.
          </p>
          {read_only ? (
            <p className="border-l-4 border-marigold bg-paper px-4 py-2.5">
              This is a demo kitchen. You can run demo orders and reply to messages. Changing the live menu needs a real
              partner account.
            </p>
          ) : (
            <button type="button" className="btn" disabled={toggle.busy} onClick={() => void toggle.run()}>
              {restaurant.is_open ? 'Close the kitchen' : 'Open the kitchen'}
            </button>
          )}
          {toggle.error && <Problem>{toggle.error}</Problem>}
        </div>
      </section>

      <section aria-live="polite">
        <h2 className="label mb-3 text-lg">Orders to cook</h2>
        {open.length === 0 && <p className="text-ink-2">No open orders. New ones appear here on their own.</p>}
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {open.map((order) => (
            <OrderSlip
              key={order.id}
              order={order}
              onMessage={() => {
                setCustomer({ id: order.user_id, name: order.user_name });
                messages.current?.scrollIntoView({ block: 'start' });
              }}
            />
          ))}
        </ul>
      </section>

      <section ref={messages} className="grid scroll-mt-4 gap-6 lg:grid-cols-[18rem_1fr]">
        <div>
          <h2 className="label mb-3 text-lg">Messages</h2>
          {threads.length === 0 && <p className="text-ink-2">Nobody has written yet.</p>}
          <ThreadList
            items={threads.map((thread) => ({ ...thread, id: thread.user_id, name: thread.user_name }))}
            selected={customer?.id ?? null}
            onSelect={(id, name) => setCustomer({ id, name })}
          />
        </div>
        {customer && (
          <div className="frame p-5">
            <h3 className="label mb-3 text-lg">{customer.name}</h3>
            <KitchenChat restaurantId={user.restaurant_id!} customerId={customer.id} />
          </div>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="label text-lg">Menu</h2>
        {!read_only && (
          <details className="frame p-5">
            <summary className="label">Add a dish</summary>
            <div className="mt-4">
              <AddDish onAdded={() => void load.run()} />
            </div>
          </details>
        )}
        <ul className="columns-1 gap-8 sm:columns-2 lg:columns-3">
          {dishes.map((dish) => (
            <li key={dish.id} className="flex break-inside-avoid items-center gap-2.5 border-b-2 border-line/60 py-1.5">
              <VegMark type={dish.veg_type} />
              <span className="grow">{dish.name}</span>
              <span>{rupees(dish.price)}</span>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
