import type { GeoPoint, Suggestion, TimeSlot, User, Weather } from '../types.js';
import type { Catalogue, SearchFilters } from './catalogue.js';

interface Mood {
  cuisines: string[];
  spice: Pick<SearchFilters, 'min_spice' | 'max_spice'>;
  reason: string;
}

const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
const WEATHER_TTL_MS = 10 * 60 * 1000;
const WEATHER_TIMEOUT_MS = 2500;
const PER_CUISINE = 2;
const MAX_DISHES = 4;
const HOT_FROM_C = 31;
const COOL_UP_TO_C = 21;

const WEATHER_MOODS: Record<Exclude<Weather['feel'], 'mild'>, Mood> = {
  rainy: {
    cuisines: ['Street Food', 'Chinese'],
    spice: { min_spice: 3 },
    reason: 'Something hot and spicy for a wet day.',
  },
  hot: { cuisines: ['Healthy', 'Desserts'], spice: { max_spice: 1 }, reason: 'Light, mild picks for the heat.' },
  cool: {
    cuisines: ['North Indian', 'Biryani'],
    spice: { min_spice: 2 },
    reason: 'Rich, warming food for a cool day.',
  },
};

const TIME_MOODS: Record<TimeSlot, Mood> = {
  breakfast: { cuisines: ['South Indian', 'Healthy'], spice: {}, reason: 'A quick start to the day.' },
  lunch: { cuisines: ['North Indian', 'Biryani'], spice: {}, reason: 'Filling enough for the afternoon.' },
  snacks: { cuisines: ['Street Food', 'Desserts'], spice: {}, reason: 'Chai-time bites.' },
  dinner: { cuisines: ['North Indian', 'Biryani'], spice: {}, reason: 'Well-rated dinners near you.' },
  'late night': { cuisines: ['Biryani', 'Chinese'], spice: {}, reason: 'Still open, still good.' },
};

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
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(now),
  );
  if (hour >= 5 && hour < 11) return 'breakfast';
  if (hour >= 11 && hour < 16) return 'lunch';
  if (hour >= 16 && hour < 19) return 'snacks';
  if (hour >= 19 && hour < 23) return 'dinner';
  return 'late night';
}

export class Suggestions {
  private readonly cache = new Map<string, { at: number; weather: Weather | null }>();

  constructor(private readonly catalogue: Catalogue) {}

  /** Sends only city-centre coordinates to the weather service, never the user's address. */
  private async weather(city: string, { lat, lng }: GeoPoint): Promise<Weather | null> {
    const cached = this.cache.get(city);
    if (cached && Date.now() - cached.at < WEATHER_TTL_MS) return cached.weather;

    let weather: Weather | null = null;
    try {
      const url = `${WEATHER_URL}?latitude=${lat.toFixed(2)}&longitude=${lng.toFixed(2)}&current=temperature_2m,weather_code`;
      const response = await fetch(url, { signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS) });
      const { current } = (await response.json()) as { current: { temperature_2m: number; weather_code: number } };
      const temperature = Math.round(current.temperature_2m);
      const [, condition, wet] = WMO_GROUPS.find(([highest]) => current.weather_code <= highest) ?? WMO_GROUPS[1]!;
      const feel = wet ? 'rainy' : temperature >= HOT_FROM_C ? 'hot' : temperature <= COOL_UP_TO_C ? 'cool' : 'mild';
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
    const mood = weather && weather.feel !== 'mild' ? WEATHER_MOODS[weather.feel] : TIME_MOODS[slot];

    const search = (filters: SearchFilters) =>
      this.catalogue
        .search(user, { max_total: user.budget, limit: PER_CUISINE, dishes_per_restaurant: 1, ...filters })
        .restaurants.flatMap((restaurant) => restaurant.top_dishes);
    const themed = mood.cuisines.flatMap((cuisine) => search({ cuisine, ...mood.spice }));
    // Not every city has every cuisine, so top the list up with whatever is good there.
    const filler = search({ limit: MAX_DISHES * 2 }).filter(
      (dish) => !themed.some(({ restaurant_id }) => restaurant_id === dish.restaurant_id),
    );
    const dishes = [...themed, ...filler].slice(0, MAX_DISHES);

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
