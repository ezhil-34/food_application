import type { ReactNode } from 'react';
import { plural, rupees } from '../lib/format';
import type { DishView } from '../lib/types';
import { Spice, VegMark } from './ui';

const Details = ({ dish }: { dish: DishView }) => (
  <p className="flex flex-wrap items-center gap-x-3 text-[0.95rem] text-ink-2">
    <span>★ {dish.rating.toFixed(1)}</span>
    <span>{dish.eta_minutes} min</span>
    <Spice level={dish.spice_level} />
    {dish.jain_friendly && <span>Jain</span>}
    {dish.allergens.length > 0 && <span>Contains {dish.allergens.join(', ').replace(/_/g, ' ')}</span>}
  </p>
);

/** Safe dishes first. Blocked ones stay visible with their reason, so nothing disappears silently. */
export function MenuList({ dishes, action }: { dishes: DishView[]; action: (dish: DishView) => ReactNode }) {
  const safe = dishes.filter((dish) => dish.safe_to_order);
  const blocked = dishes.filter((dish) => !dish.safe_to_order);
  return (
    <div className="space-y-4">
      {safe.length === 0 && <p>Nothing on this menu fits your diet and allergies.</p>}
      <ul className="divide-y-2 divide-line/60">
        {safe.map((dish) => (
          <li key={dish.id} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 py-2.5">
            <VegMark type={dish.veg_type} />
            <div className="min-w-0">
              <p className="leading-tight">
                <span className="label">{dish.name}</span>
              </p>
              <Details dish={dish} />
            </div>
            <div className="flex flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-4">
              <span className="label">{rupees(dish.price)}</span>
              {action(dish)}
            </div>
          </li>
        ))}
      </ul>
      {blocked.length > 0 && (
        <details className="border-2 border-line px-4 py-2.5">
          <summary className="label">{plural(blocked.length, 'dish', 'dishes')} you can't order here</summary>
          <ul className="mt-2 space-y-1.5">
            {blocked.map((dish) => (
              <li key={dish.id} className="flex gap-2.5">
                <span className="mt-1">
                  <VegMark type={dish.veg_type} />
                </span>
                {dish.blocked_reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
