import { useState } from 'react';
import { MatchboxLabel } from '../components/MatchboxLabel';
import { Tracker } from '../components/Tracker';
import { Problem } from '../components/ui';
import { api } from '../lib/api';
import { canCancel, dateOf, isActive, joinWords, rupees, STATUS_LABELS } from '../lib/format';
import { useAction } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { Order } from '../lib/types';

const contents = (order: Order) => joinWords(order.items.map(({ quantity, name }) => `${quantity} × ${name}`));

function Active({ order }: { order: Order }) {
  const { upsertOrder, cuisineOf, go } = useSession();
  const [sure, setSure] = useState(false);
  const cancel = useAction(async () => upsertOrder((await api.cancel(order.id)).order));
  return (
    <li className="frame grid gap-5 p-5 md:grid-cols-[11rem_1fr] md:items-center">
      <MatchboxLabel
        name={order.restaurant_name}
        cuisine={cuisineOf(order.restaurant_id)}
        note={STATUS_LABELS[order.status]}
        className="hidden w-full md:block"
      />
      <div className="space-y-4">
        <div className="flex flex-wrap justify-between gap-x-4">
          <h2 className="display pt-1 text-xl">{order.restaurant_name}</h2>
          <p className="font-mono text-[0.85rem] text-ink-2">{order.id}</p>
        </div>
        <p>
          {contents(order)}. {rupees(order.total)} to {order.delivery_address}.
        </p>
        <Tracker order={order} />
        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" className="btn btn-sm" onClick={() => go(`/inbox/${order.restaurant_id}`)}>
            Message the restaurant
          </button>
          {canCancel(order.status) &&
            (sure ? (
              <>
                <span>Cancel this order?</span>
                <button
                  type="button"
                  className="btn btn-go btn-sm"
                  disabled={cancel.busy}
                  onClick={() => void cancel.run()}
                >
                  Yes, cancel it
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setSure(false)}>
                  Keep it
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-sm" onClick={() => setSure(true)}>
                Cancel order
              </button>
            ))}
        </div>
        {cancel.error && <Problem>{cancel.error}</Problem>}
      </div>
    </li>
  );
}

export function Orders() {
  const { orders, setCart, go } = useSession();
  const active = orders.filter(({ status }) => isActive(status));
  const past = orders.filter(({ status }) => !isActive(status));
  const repeat = useAction(async (order: Order) => {
    await api.clearCart();
    for (const { dish_id, quantity } of order.items) setCart((await api.addToCart(dish_id, quantity)).cart);
  });

  return (
    <div className="space-y-7">
      <h1 className="display text-[clamp(2rem,5vw,3.4rem)]">Your orders</h1>
      {orders.length === 0 && (
        <div className="space-y-4">
          <p>You haven't ordered yet.</p>
          <button type="button" className="btn btn-ink" onClick={() => go('/')}>
            Ask Genie for something
          </button>
        </div>
      )}
      {active.length > 0 && (
        <ul className="space-y-5">
          {active.map((order) => (
            <Active key={order.id} order={order} />
          ))}
        </ul>
      )}
      {past.length > 0 && (
        <section>
          <h2 className="label mb-2 text-lg">Earlier</h2>
          {repeat.error && <Problem>{repeat.error}</Problem>}
          <ul className="divide-y-2 divide-line border-y-2 border-line">
            {past.map((order) => (
              <li key={order.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3">
                <div className="min-w-0 grow basis-64">
                  <p className="label">{order.restaurant_name}</p>
                  <p>{contents(order)}</p>
                  <p className="text-ink-2">
                    {order.status === 'CANCELLED' ? order.status_history.at(-1)!.note : STATUS_LABELS[order.status]},{' '}
                    {dateOf(order.created_at)}
                  </p>
                </div>
                <span className="label">{rupees(order.total)}</span>
                <button type="button" className="btn btn-sm" onClick={() => go(`/inbox/${order.restaurant_id}`)}>
                  Message
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={repeat.busy}
                  onClick={() => void repeat.run(order)}
                >
                  Order again
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
