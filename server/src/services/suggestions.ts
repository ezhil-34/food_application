import { CITY_COORDS } from '../config.js';
import type { User, WeatherSuggestion } from '../types.js';
import { searchDishes } from './commerce.js';

interface WeatherCacheEntry {
  fetchedAt: number;
  temperature_c: number | null;
  condition: string;
  is_rainy: boolean;
  is_hot: boolean;
  is_cool: boolean;
  source: 'open-meteo' | 'time-of-day';
}

const WEATHER_TTL_MS = 10 * 60 * 1000;
const weatherCache = new Map<string, WeatherCacheEntry>();

function decodeWmoCode(code: number): { condition: string; is_rainy: boolean } {
  if (code === 0) return { condition: 'Clear sky', is_rainy: false };
  if (code <= 3) return { condition: 'Partly cloudy', is_rainy: false };
  if (code <= 48) return { condition: 'Misty / Foggy', is_rainy: false };
  if (code <= 67) return { condition: 'Rainy', is_rainy: true };
  if (code <= 77) return { condition: 'Chilly showers', is_rainy: true };
  if (code <= 82) return { condition: 'Rain showers', is_rainy: true };
  if (code >= 95) return { condition: 'Thunderstorm', is_rainy: true };
  return { condition: 'Pleasant', is_rainy: false };
}

async function fetchLiveWeather(city: string): Promise<WeatherCacheEntry> {
  const cached = weatherCache.get(city);
  if (cached && Date.now() - cached.fetchedAt < WEATHER_TTL_MS) {
    return cached;
  }

  const coords = CITY_COORDS[city] || CITY_COORDS.Bengaluru;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lng}&current=temperature_2m,weather_code&timezone=Asia%2FKolkata`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    const temp = typeof data.current?.temperature_2m === 'number' ? Math.round(data.current.temperature_2m) : null;
    const code = typeof data.current?.weather_code === 'number' ? data.current.weather_code : 1;
    const { condition, is_rainy } = decodeWmoCode(code);

    const entry: WeatherCacheEntry = {
      fetchedAt: Date.now(),
      temperature_c: temp,
      condition,
      is_rainy,
      is_hot: temp !== null && temp >= 31,
      is_cool: temp !== null && temp <= 21,
      source: 'open-meteo',
    };
    weatherCache.set(city, entry);
    return entry;
  } catch {
    const fallback: WeatherCacheEntry = {
      fetchedAt: Date.now(),
      temperature_c: null,
      condition: 'Pleasant',
      is_rainy: false,
      is_hot: false,
      is_cool: false,
      source: 'time-of-day',
    };
    weatherCache.set(city, fallback);
    return fallback;
  }
}

function getIstTimeSlot(): WeatherSuggestion['time_slot'] {
  const istHour = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      hour12: false,
    }).format(new Date())
  );
  if (istHour >= 5 && istHour < 11) return 'breakfast';
  if (istHour >= 11 && istHour < 16) return 'lunch';
  if (istHour >= 16 && istHour < 19) return 'evening_snack';
  if (istHour >= 19 && istHour < 23) return 'dinner';
  return 'late_night';
}

export async function getWeatherAndTimeSuggestions(user: User): Promise<WeatherSuggestion> {
  const city = user.city || 'Bengaluru';
  const weather = await fetchLiveWeather(city);
  const timeSlot = getIstTimeSlot();

  let cuisines: string[] = [];
  let minSpice: number | undefined;
  let maxSpice: number | undefined;
  let headline = '';
  let reason = '';

  if (weather.is_rainy) {
    cuisines = ['Street Food', 'Chinese', 'South Indian'];
    minSpice = 3;
    headline = `Rainy ${weather.temperature_c !== null ? `${weather.temperature_c}°C` : ''} in ${city} — craving something hot & crispy?`;
    reason = 'Warm, spicy comfort food pairs best with rainy weather.';
  } else if (weather.is_hot) {
    cuisines = ['Healthy', 'Desserts', 'South Indian'];
    maxSpice = 2;
    headline = `Hot ${weather.temperature_c}°C in ${city} — beat the heat!`;
    reason = 'Light, cooling dishes and sweet treats to keep you refreshed.';
  } else if (weather.is_cool) {
    cuisines = ['North Indian', 'Biryani', 'Chinese'];
    minSpice = 3;
    headline = `Cool ${weather.temperature_c}°C in ${city} — time for cozy comfort food`;
    reason = 'Rich, aromatic curries and hot biryani for cool weather.';
  } else {
    switch (timeSlot) {
      case 'breakfast':
        cuisines = ['South Indian', 'Healthy'];
        headline = `Good morning in ${city}! Ready for a fresh breakfast?`;
        reason = 'Light, energizing morning picks matched to your profile.';
        break;
      case 'lunch':
        cuisines = ['Biryani', 'North Indian', 'South Indian'];
        headline = `Lunchtime in ${city} — hearty picks under your budget`;
        reason = 'Top-rated midday favorites delivered fast.';
        break;
      case 'evening_snack':
        cuisines = ['Street Food', 'Desserts', 'Chinese'];
        headline = `Evening cravings in ${city}?`;
        reason = 'Crispy snacks and sweet bites for chai-time.';
        break;
      case 'late_night':
        cuisines = ['Biryani', 'Chinese', 'Street Food'];
        headline = `Late-night hunger in ${city}?`;
        reason = 'Quick, comforting late-night options still open.';
        break;
      default:
        cuisines = ['North Indian', 'Biryani', 'South Indian'];
        headline = `Dinner time in ${city}${weather.temperature_c !== null ? ` · ${weather.temperature_c}°C ${weather.condition}` : ''}`;
        reason = 'Cozy dinner favorites tailored to your diet & allergens.';
    }
  }

  const dishes = (
    await Promise.all(
      cuisines.slice(0, 2).map((cuisine) =>
        searchDishes(user, {
          city,
          cuisine,
          min_spice: minSpice,
          max_spice: maxSpice,
          limit: 3,
        })
      )
    )
  )
    .flat()
    .slice(0, 6);

  return {
    city,
    temperature_c: weather.temperature_c,
    condition: weather.condition,
    is_rainy: weather.is_rainy,
    is_hot: weather.is_hot,
    is_cool: weather.is_cool,
    time_slot: timeSlot,
    headline,
    reason,
    source: weather.source,
    recommended_cuisines: cuisines,
    dishes,
  };
}
