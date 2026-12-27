import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { Order } from '../lib/types';
import { Problem } from './ui';

/** The customer's half of the handover. Shown only while the rider has the food. */
export function DeliveryCode({ order }: { order: Order }) {
  const { upsertOrder } = useSession();
  const [code, setCode] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const load = useAction(async () => setCode((await api.deliveryCode(order.id)).code));
  useEffect(() => void load.run(), [load.run, order.id]);
  const confirm = useAction(async () => upsertOrder((await api.confirmReceipt(order.id)).order));

  return (
    <section aria-label="Delivery code" className="mt-4 space-y-2 border-2 border-ink bg-marigold px-4 py-3">
      {load.error && <Problem onRetry={() => void load.run()}>{load.error}</Problem>}
      {code && (
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="label">Delivery code</span>
          <output className="font-mono text-2xl font-medium tracking-[0.18em]">{code}</output>
        </p>
      )}
      <p className="leading-snug">
        Tell the rider once the food is in your hands. Don't send it in a message or say it on a call.
      </p>
      {sure ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>Do you have your food?</span>
          <button
            type="button"
            className="btn btn-ink btn-sm"
            disabled={confirm.busy}
            onClick={() => void confirm.run()}
          >
            Yes, I have it
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setSure(false)}>
            Not yet
          </button>
        </div>
      ) : (
        <button type="button" className="underline underline-offset-4" onClick={() => setSure(true)}>
          The rider can't enter the code
        </button>
      )}
      {confirm.error && <Problem>{confirm.error}</Problem>}
    </section>
  );
}
