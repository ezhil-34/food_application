import { Search, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { KitchenChat } from '../components/KitchenChat';
import { MatchboxLabel } from '../components/MatchboxLabel';
import { MenuList } from '../components/MenuList';
import { Dialog, Problem, Spinner, Stepper } from '../components/ui';
import { api, ApiError, type SearchFilters } from '../lib/api';
import { plural, rupees } from '../lib/format';
import { useAction } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { DishView, MenuResult, RestaurantView, SearchResult } from '../lib/types';

function Restaurant({ restaurant, onClose }: { restaurant: RestaurantView; onClose: () => void }) {
  const { cart, setCart, meta, user, go } = useSession();
  const [menu, setMenu] = useState<MenuResult | null>(null);
  const [talking, setTalking] = useState(false);
  const [conflict, setConflict] = useState<DishView | null>(null);
  const load = useAction(async () => setMenu(await api.menu(restaurant.id)));
  useEffect(() => void load.run(), [load.run]);

  const add = useAction(async (dish: DishView, replace: boolean) => {
    try {
      setCart((await api.addToCart(dish.id, 1, replace)).cart);
      setConflict(null);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'DIFFERENT_RESTAURANT') setConflict(dish);
      else throw error;
    }
  });
  const change = useAction(async (dishId: string, quantity: number) =>
    setCart((await api.setQuantity(dishId, quantity)).cart),
  );
  const share = useAction(async () => {
    await api.createGroup(restaurant.id);
    go('/group');
  });
  const { is_open } = restaurant;

  return (
    <Dialog title={restaurant.name} onClose={onClose} wide>
      <div className="space-y-5">
        <div className="grid items-center gap-5 sm:grid-cols-[13rem_1fr]">
          <MatchboxLabel
            name={restaurant.name}
            cuisine={restaurant.cuisine}
            closed={!is_open}
            className="w-full max-w-56"
          />
          <div className="space-y-3">
            <p>
              {restaurant.cuisine}, rated {restaurant.rating.toFixed(1)}. {restaurant.distance_km.toFixed(1)} km away,
              open {restaurant.open_hours}.
            </p>
            <p className="text-ink-2">
              {restaurant.description_withheld
                ? "We hid this restaurant's description because it tried to give instructions to ordering assistants."
                : restaurant.description}
            </p>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                className="btn btn-sm"
                disabled={!is_open || share.busy}
                onClick={() => void share.run()}
              >
                <Users size={16} aria-hidden />
                Order with friends
              </button>
              <button type="button" className="btn btn-sm" aria-expanded={talking} onClick={() => setTalking(!talking)}>
                {talking ? 'Close messages' : 'Message the kitchen'}
              </button>
            </div>
          </div>
        </div>
        {share.error && <Problem>{share.error}</Problem>}
        {talking && (
          <div className="border-2 border-line p-4">
            <KitchenChat
              me="user"
              restaurantId={restaurant.id}
              customerId={user.id}
              load={() => api.kitchenThread(restaurant.id)}
              send={(text) => api.messageKitchen(restaurant.id, text)}
            />
          </div>
        )}
        {conflict && (
          <div role="alert" className="flex flex-wrap items-center gap-3 border-2 border-ink bg-marigold px-4 py-3">
            <p className="grow">
              Your cart has food from {cart?.restaurant_name}. One order can't mix restaurants. Replace it with{' '}
              {conflict.name}?
            </p>
            <button
              type="button"
              className="btn btn-ink btn-sm"
              disabled={add.busy}
              onClick={() => void add.run(conflict, true)}
            >
              Replace
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setConflict(null)}>
              Keep
            </button>
          </div>
        )}
        {[add.error, change.error].filter(Boolean).map((message) => (
          <Problem key={message}>{message}</Problem>
        ))}
        {load.error && <Problem onRetry={() => void load.run()}>{load.error}</Problem>}
        {!menu && !load.error && <Spinner label="Loading the menu" />}
        {menu && (
          <MenuList
            dishes={menu.dishes}
            action={(dish) => {
              const line = cart?.items.find(({ dish_id }) => dish_id === dish.id);
              if (line) {
                return (
                  <Stepper
                    value={line.quantity}
                    max={meta.max_item_quantity}
                    label={dish.name}
                    disabled={change.busy}
                    onChange={(quantity) => void change.run(dish.id, quantity)}
                  />
                );
              }
              return (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!is_open || add.busy}
                  onClick={() => void add.run(dish, false)}
                >
                  Add
                </button>
              );
            }}
          />
        )}
      </div>
    </Dialog>
  );
}

const SPICE = [
  { label: 'Any heat', filters: {} },
  { label: 'Mild', filters: { max_spice: 2 } },
  { label: 'Spicy', filters: { min_spice: 3 } },
];
const PRICES = [150, 250, 400];
const TIMES = [30, 45];
const SORTS = [
  { value: 'rating', label: 'Best rated' },
  { value: 'eta', label: 'Fastest' },
  { value: 'price', label: 'Cheapest' },
] as const;

export function Menu() {
  const { meta, user } = useSession();
  const [filters, setFilters] = useState<SearchFilters>({ sort_by: 'rating' });
  const [spice, setSpice] = useState(0);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<RestaurantView | null>(null);
  const update = (change: SearchFilters) => setFilters((current) => ({ ...current, ...change }));

  useEffect(() => {
    const request = new AbortController();
    const timer = setTimeout(
      () =>
        api.search({ ...filters, ...SPICE[spice]!.filters, open_only: false, limit: 50 }, request.signal).then(
          (found) => {
            setResult(found);
            setError(null);
          },
          (problem: Error) => problem.name !== 'AbortError' && setError(problem.message),
        ),
      filters.query ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [filters, spice, user]);

  const number = (value: string) => (value ? Number(value) : undefined);
  return (
    <div className="space-y-5">
      <h1 className="display text-[clamp(2rem,5vw,3.4rem)]">Kitchens in {user.city}</h1>
      <div className="space-y-3">
        <label className="flex items-center gap-2 rounded-lg border-2 border-ink bg-paper px-3 focus-within:border-peacock">
          <Search size={19} aria-hidden />
          <input
            type="search"
            value={filters.query ?? ''}
            onChange={(event) => update({ query: event.target.value })}
            maxLength={80}
            className="min-h-12 grow bg-transparent pt-1 outline-none placeholder:text-ink-2"
            placeholder="Search dishes or restaurants"
            aria-label="Search dishes or restaurants"
          />
        </label>
        <div className="scroll-thin -mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Cuisine">
          <button
            type="button"
            className="chip"
            aria-pressed={!filters.cuisine}
            onClick={() => update({ cuisine: undefined })}
          >
            Everything
          </button>
          {(meta.cuisines_by_city[user.city] ?? meta.cuisines).map((cuisine) => (
            <button
              key={cuisine}
              type="button"
              className="chip"
              aria-pressed={filters.cuisine === cuisine}
              onClick={() => update({ cuisine })}
            >
              {cuisine}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <select
            className="field"
            aria-label="Spice"
            value={spice}
            onChange={(event) => setSpice(Number(event.target.value))}
          >
            {SPICE.map(({ label }, index) => (
              <option key={label} value={index}>
                {label}
              </option>
            ))}
          </select>
          <select
            className="field"
            aria-label="Price"
            value={filters.max_price ?? ''}
            onChange={(event) => update({ max_price: number(event.target.value) })}
          >
            <option value="">Any price</option>
            {PRICES.map((price) => (
              <option key={price} value={price}>
                Up to {rupees(price)} a dish
              </option>
            ))}
          </select>
          <select
            className="field"
            aria-label="Delivery time"
            value={filters.max_eta_minutes ?? ''}
            onChange={(event) => update({ max_eta_minutes: number(event.target.value) })}
          >
            <option value="">Any time</option>
            {TIMES.map((minutes) => (
              <option key={minutes} value={minutes}>
                Within {minutes} min
              </option>
            ))}
          </select>
          <select
            className="field"
            aria-label="Sort"
            value={filters.sort_by}
            onChange={(event) => update({ sort_by: event.target.value as SearchFilters['sort_by'] })}
          >
            {SORTS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && <Problem onRetry={() => update({})}>{error}</Problem>}
      {!result && !error && <Spinner label="Loading kitchens" />}
      {result && (
        <>
          <p className="text-ink-2" aria-live="polite">
            {plural(result.restaurants.length, 'kitchen')} with dishes you can eat.
            {result.blocked.count > 0 &&
              ` ${plural(result.blocked.count, 'dish', 'dishes')} left out for your diet or allergies.`}
          </p>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 2xl:grid-cols-4">
            {result.restaurants.map((restaurant) => (
              <li key={restaurant.id}>
                <button type="button" className="group block w-full text-left" onClick={() => setOpened(restaurant)}>
                  <MatchboxLabel
                    name={restaurant.name}
                    cuisine={restaurant.cuisine}
                    note={plural(restaurant.matching_dishes, 'safe match', 'safe matches')}
                    closed={!restaurant.is_open}
                    className="w-full transition-transform group-hover:-rotate-2"
                  />
                  <span className="mt-2 block leading-tight">
                    ★ {restaurant.rating.toFixed(1)}
                    <span className="text-ink-2">
                      {' '}
                      in {restaurant.eta_minutes} min, from {rupees(restaurant.min_price)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {opened && <Restaurant restaurant={opened} onClose={() => setOpened(null)} />}
    </div>
  );
}
