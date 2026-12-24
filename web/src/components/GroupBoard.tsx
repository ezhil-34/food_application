import { rupees } from '../lib/format';
import type { DishView, PublicGroupOrder } from '../lib/types';
import { MenuList } from './MenuList';
import { Stepper, VegMark } from './ui';

interface Props {
  group: PublicGroupOrder;
  menu: DishView[];
  /** Whose dishes the steppers change. */
  me: string;
  max: number;
  busy: boolean;
  onChange: (dishId: string, quantity: number) => void;
}

/** The shared basket and menu. The host and invited friends see the same board. */
export function GroupBoard({ group, menu, me, max, busy, onChange }: Props) {
  const open = group.status === 'OPEN';
  return (
    <div className="grid items-start gap-7 lg:grid-cols-[1fr_20rem]">
      {open && (
        <section aria-label="Menu" className="max-lg:order-2">
          <MenuList
            dishes={menu}
            action={(dish) => {
              const mine = group.items.find((item) => item.dish_id === dish.id && item.participant_id === me);
              return mine ? (
                <Stepper
                  value={mine.quantity}
                  max={max}
                  label={dish.name}
                  disabled={busy}
                  onChange={(quantity) => onChange(dish.id, quantity)}
                />
              ) : (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onChange(dish.id, 1)}>
                  Add
                </button>
              );
            }}
          />
        </section>
      )}
      <section className="ticket space-y-3 px-5 lg:sticky lg:top-5" aria-label="Group basket" aria-live="polite">
        <h2 className="display font-sans text-xl">{group.restaurant_name}</h2>
        {group.participants.map((person) => {
          const items = group.items.filter(({ participant_id }) => participant_id === person.id);
          return (
            <div key={person.id} className="space-y-1">
              <hr className="tear" />
              <h3 className="label pt-1.5 font-sans text-base">
                {person.name}
                {person.id === me && ' (you)'}
              </h3>
              {items.length === 0 && <p className="text-ink-2">Still choosing</p>}
              {items.map((item) => (
                <p key={item.id} className="flex gap-2">
                  <VegMark type={item.veg_type} />
                  <span className="grow">
                    {item.quantity} × {item.name}
                  </span>
                  <span>{rupees(item.unit_price * item.quantity)}</span>
                </p>
              ))}
            </div>
          );
        })}
        <hr className="tear" />
        <p className="flex items-baseline justify-between font-sans">
          <span className="label">Total with delivery and tax</span>
          <span className="display text-2xl">{rupees(group.estimated_total)}</span>
        </p>
      </section>
    </div>
  );
}
