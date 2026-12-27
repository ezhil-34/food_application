import { useEffect, useState } from 'react';
import { CodeForm } from '../components/CodeForm';
import { Problem, Spinner } from '../components/ui';
import { Wordmark } from '../components/Wordmark';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import type { DeliveryView, Meta } from '../lib/types';

/** What the rider sees at /d/…. No account: the link opens this one delivery. */
export function Rider({ token, meta }: { token: string; meta: Meta }) {
  const [delivery, setDelivery] = useState<DeliveryView | null>(null);
  const load = useAction(async () => setDelivery((await api.delivery(token)).delivery));
  useEffect(() => {
    document.title = 'Delivery, Twiggy';
    void load.run();
  }, [load.run]);

  return (
    <main className="mx-auto max-w-lg space-y-6 px-4 py-6">
      <Wordmark />
      {load.error && <Problem onRetry={() => void load.run()}>{load.error}</Problem>}
      {!delivery && !load.error && <Spinner label="Opening the delivery" />}
      {delivery?.drop && (
        <>
          <h1 className="display text-[clamp(1.9rem,7vw,2.8rem)]">Deliver to {delivery.drop.customer_name}</h1>
          <p className="text-lg">{delivery.drop.address}</p>
          <div className="ticket space-y-2 px-5">
            <h2 className="label font-sans text-base">{delivery.restaurant_name}</h2>
            <ul>
              {delivery.drop.items.map(({ name, quantity }) => (
                <li key={name}>
                  {quantity} × {name}
                </li>
              ))}
            </ul>
          </div>
          <section className="frame space-y-3 p-5">
            <h2 className="label text-lg">Hand over the food, then ask for the code</h2>
            <CodeForm
              digits={meta.delivery_code_length}
              onSubmit={async (code) => setDelivery((await api.completeDelivery(token, code)).delivery)}
            />
          </section>
        </>
      )}
      {delivery && !delivery.drop && (
        <>
          <h1 className="display text-[clamp(1.9rem,7vw,2.8rem)]">
            {delivery.status === 'DELIVERED' ? 'Delivered. Thank you.' : 'This delivery was called off.'}
          </h1>
          <p>You can close this page.</p>
        </>
      )}
    </main>
  );
}
