import { config } from '../config.js';
import { SUGGESTIONS } from '../lib/reference.js';
import { TIME_SLOTS, type GeoPoint, type Suggestion, type TimeSlot, type User, type Weather } from '../types.js';
import type { Catalogue, SearchFilters } from './catalogue.js';

/** WMO weather interpretation codes, grouped. Each entry is the highest code in its group. */
const WMO_GROUPS: Array<[number, string, boolean]> = [
  [0, 'clear', false],
  [3, 'cloudy', false],
  [48, 'foggy', false],
  [67, 'raining', true],
  [77, 'snowing', false],
  [82, 'showers', true],
  [99, 'stormy', true],
];

function timeSlot(now = new Date()): TimeSlot {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: config.TIME_ZONE, hour: '2-digit', hourCycle: 'h23' }).format(now),
  );
  // Hours before the first slot of the day still belong to the last one of the night.
  const slots = TIME_SLOTS.toSorted((a, b) => SUGGESTIONS.time[b].from_hour - SUGGESTIONS.time[a].from_hour);
  return slots.find((slot) => hour >= SUGGESTIONS.time[slot].from_hour) ?? slots[0]!;
}

export class Suggestions {
  private readonly cache = new Map<string, { at: number; weather: Weather | null }>();

  constructor(private readonly catalogue: Catalogue) {}

  /** Sends only city-centre coordinates to the weather service, never the user's address. */
  private async weather(city: string, { lat, lng }: GeoPoint): Promise<Weather | null> {
    const cached = this.cache.get(city);
    if (cached && Date.now() - cached.at < config.WEATHER_TTL_MS) return cached.weather;

    let weather: Weather | null = null;
    try {
      const url = `${config.WEATHER_URL}?latitude=${lat.toFixed(2)}&longitude=${lng.toFixed(2)}&current=temperature_2m,weather_code`;
      const response = await fetch(url, { signal: AbortSignal.timeout(config.WEATHER_TIMEOUT_MS) });
      const { current } = (await response.json()) as { current: { temperature_2m: number; weather_code: number } };
      const temperature = Math.round(current.temperature_2m);
      const [, condition, wet] = WMO_GROUPS.find(([highest]) => current.weather_code <= highest) ?? WMO_GROUPS[1]!;
      const feel = wet
        ? 'rainy'
        : temperature >= SUGGESTIONS.hot_from_c
          ? 'hot'
          : temperature <= SUGGESTIONS.cool_up_to_c
            ? 'cool'
            : 'mild';
      weather = { temperature_c: temperature, condition, feel };
    } catch {
      // Weather only sharpens the suggestion; time of day is enough without it.
    }
    this.cache.set(city, { at: Date.now(), weather });
    return weather;
  }

  async forUser(user: User): Promise<Suggestion> {
    const slot = timeSlot();
    const weather = await this.weather(user.city, this.catalogue.centreOf(user.city));
    const mood = weather && weather.feel !== 'mild' ? SUGGESTIONS.weather[weather.feel] : SUGGESTIONS.time[slot];

    const search = (filters: SearchFilters) =>
      this.catalogue
        .search(user, {
          max_total: user.budget,
          limit: SUGGESTIONS.restaurants_per_cuisine,
          dishes_per_restaurant: 1,
          ...filters,
        })
        .restaurants.flatMap((restaurant) => restaurant.top_dishes);
    const themed = mood.cuisines.flatMap((cuisine) => search({ cuisine, ...mood.spice }));
    // Not every city has every cuisine, so top the list up with whatever is good there.
    const filler = search({ limit: SUGGESTIONS.dishes * 2 }).filter(
      (dish) => !themed.some(({ restaurant_id }) => restaurant_id === dish.restaurant_id),
    );
    const dishes = [...themed, ...filler].slice(0, SUGGESTIONS.dishes);

    return {
      city: user.city,
      time_slot: slot,
      weather,
      headline: weather
        ? `${weather.temperature_c}°C and ${weather.condition} in ${user.city}`
        : `${slot[0]!.toUpperCase()}${slot.slice(1)} in ${user.city}`,
      reason: mood.reason,
      dishes,
    };
  }
}
