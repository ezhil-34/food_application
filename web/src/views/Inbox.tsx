import { KitchenChat } from '../components/KitchenChat';
import { ThreadList } from '../components/ThreadList';
import { useSession } from '../lib/session';

/** A customer's conversations with restaurants. /inbox/R001 opens one, even before the first message. */
export function Inbox({ restaurantId }: { restaurantId: string | null }) {
  const { user, threads, restaurantNamed, go } = useSession();
  return (
    <div className="space-y-6">
      <h1 className="display text-[clamp(2rem,5vw,3.4rem)]">Messages</h1>
      {threads.length === 0 && !restaurantId && (
        <div className="space-y-4">
          <p>
            Ask a restaurant about ingredients, spice or timing. Open one from the menu, or from one of your orders.
          </p>
          <button type="button" className="btn btn-ink" onClick={() => go('/menu')}>
            Find a restaurant
          </button>
        </div>
      )}
      <div className="grid items-start gap-6 xl:grid-cols-[16rem_minmax(0,1fr)]">
        {threads.length > 0 && (
          <ThreadList
            items={threads.map((thread) => ({ ...thread, id: thread.restaurant_id, name: thread.restaurant_name }))}
            selected={restaurantId}
            onSelect={(id) => go(`/inbox/${id}`)}
          />
        )}
        {restaurantId && (
          <section className="frame p-5">
            <h2 className="label mb-3 text-lg">{restaurantNamed(restaurantId)}</h2>
            <KitchenChat restaurantId={restaurantId} customerId={user.id} />
          </section>
        )}
      </div>
    </div>
  );
}
