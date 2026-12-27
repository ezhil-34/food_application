import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { plural, rupees } from '../lib/format';
import { useAction, useSeconds } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { Order, OrderPreview } from '../lib/types';
import { Problem, Stepper, VegMark } from './ui';

const STAMP_MS = 8000;

/** True for a moment after an order goes through, whether it came from here, the chat or another assistant. */
function useJustPlaced(newest: Order | undefined): boolean {
  const [stamped, setStamped] = useState(false);
  const id = newest?.id;
  const placedAt = newest?.created_at;
  useEffect(() => {
    if (!id || !placedAt || Date.now() - Date.parse(placedAt) > STAMP_MS) return;
    setStamped(true);
    const timer = setTimeout(() => setStamped(false), STAMP_MS);
    return () => clearTimeout(timer);
  }, [id, placedAt]);
  return stamped;
}

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-3">
    <dt>{label}</dt>
    <dd>{value}</dd>
  </div>
);

/** Holds a confirmation id and its countdown. Mounted per preview, so a new preview starts fresh. */
function Confirm({ preview, onPlaced }: { preview: OrderPreview; onPlaced: () => void }) {
  const { upsertOrder, setPreview, meta } = useSession();
  const [askedTwice, setAskedTwice] = useState(false);
  const left = Math.max(0, Math.ceil((Date.parse(preview.expires_at) - useSeconds(true)) / 1000));
  const { total } = preview.cart;

  const place = useAction(async () => {
    try {
      const { order } = await api.place(preview.confirmation_id, askedTwice);
      upsertOrder(order);
      setPreview(null);
      onPlaced();
    } catch (error) {
      // The server refuses a large order the first time, so that it is always asked about twice.
      const asksAgain = error instanceof ApiError && error.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED';
      if (!asksAgain || askedTwice) throw error;
      setAskedTwice(true);
    }
  });

  return (
    <div className="animate-print space-y-3">
      <hr className="tear" />
      <p>To: {preview.delivery_address}</p>
      {preview.warnings.map((warning) => (
        <p key={warning} className="border-l-4 border-marigold pl-2.5">
          {warning}
        </p>
      ))}
      <p className="flex justify-between gap-2 text-ink-2">
        <span>{preview.confirmation_id}</span>
        <span>{left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left` : 'expired'}</span>
      </p>
      {askedTwice && (
        <p role="alert" className="font-medium">
          This is above {rupees(meta.high_value_threshold)}. Are you sure?
        </p>
      )}
      <button
        type="button"
        className="btn btn-go w-full font-sans text-lg"
        disabled={place.busy || left === 0}
        onClick={() => void place.run()}
      >
        {askedTwice ? `Yes, order for ${rupees(total)}` : `Place order, ${rupees(total)}`}
      </button>
      {place.error && <Problem>{place.error}</Problem>}
    </div>
  );
}

/** The cart, shown as the slip the kitchen would get. Shared live with every connected assistant. */
export function Ticket() {
  const { cart, setCart, preview, setPreview, meta, go, orders } = useSession();
  const justPlaced = useJustPlaced(orders[0]);
  const edit = useAction(async (dishId: string, quantity: number) =>
    setCart((await api.setQuantity(dishId, quantity)).cart),
  );
  const clear = useAction(async () => setCart((await api.clearCart()).cart));
  const check = useAction(async () => setPreview(await api.preview()));

  if (!cart || cart.items.length === 0) {
    return (
      <section className="ticket px-5 text-center" aria-label="Your order">
        {justPlaced ? (
          <p className="animate-stamp stamp my-6 font-sans text-3xl text-leaf">PLACED</p>
        ) : (
          <p className="mx-auto max-w-[26ch] py-6 text-ink-2">
            Nothing on the ticket yet. Ask Genie, or pick a dish from the menu.
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="ticket space-y-3 px-5" aria-label="Your order">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 className="display font-sans text-xl">{cart.restaurant_name}</h2>
          <p className="mt-1 text-ink-2">
            {plural(cart.item_count, 'item')}, about {cart.eta_minutes} min
          </p>
        </div>
        <button
          type="button"
          className="font-sans text-base underline decoration-2 underline-offset-4 hover:decoration-chilli"
          onClick={() => void clear.run()}
        >
          Clear
        </button>
      </header>
      <hr className="tear" />
      <ul className="space-y-3">
        {cart.items.map((item) => (
          <li key={item.dish_id} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2.5 gap-y-1.5">
            <VegMark type={item.veg_type} />
            <span className="leading-snug">{item.name}</span>
            <span>{rupees(item.line_total)}</span>
            <span className="col-start-2">
              <Stepper
                value={item.quantity}
                max={meta.max_item_quantity}
                label={item.name}
                disabled={edit.busy}
                onChange={(quantity) => void edit.run(item.dish_id, quantity)}
              />
            </span>
          </li>
        ))}
      </ul>
      <hr className="tear" />
      <dl className="space-y-0.5">
        <Row label="Dishes" value={rupees(cart.subtotal)} />
        <Row label="Delivery" value={rupees(cart.delivery_fee)} />
        <Row label={`Tax ${Math.round(meta.tax_rate * 100)}%`} value={rupees(cart.taxes)} />
        <div className="flex items-baseline justify-between pt-2 font-sans">
          <dt className="label">Total</dt>
          <dd className="display text-3xl">{rupees(cart.total)}</dd>
        </div>
      </dl>
      {cart.over_budget && !preview && <p className="text-chilli">Over your usual {rupees(cart.budget)}.</p>}
      {preview ? (
        <Confirm key={preview.confirmation_id} preview={preview} onPlaced={() => go('/orders')} />
      ) : (
        <button
          type="button"
          className="btn btn-ink w-full font-sans text-lg"
          disabled={check.busy}
          onClick={() => void check.run()}
        >
          Review order
        </button>
      )}
      {[edit.error, clear.error, check.error].filter(Boolean).map((message) => (
        <Problem key={message}>{message}</Problem>
      ))}
    </section>
  );
}
