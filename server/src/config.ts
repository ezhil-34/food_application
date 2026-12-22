import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const ROOT_DIR = path.resolve(__dirname, '../..');
export const DATASET_DIR = path.join(ROOT_DIR, 'dataset', 'twiggy_genie_v1');
export const DB_PATH = process.env.DB_PATH || path.join(ROOT_DIR, 'server', 'data', 'twiggy.db');
export const PORT = Number(process.env.PORT || 3001);
export const DELIVERY_FEE = 29;
export const TAX_RATE = 0.05;
export const HIGH_VALUE_THRESHOLD = 2000;
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export const CITY_COORDS: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, defaultAddress: '12th Main, Indiranagar, Bengaluru' },
  Mumbai: { lat: 19.076, lng: 72.8777, defaultAddress: 'Pali Hill, Bandra West, Mumbai' },
  Delhi: { lat: 28.6139, lng: 77.209, defaultAddress: 'Hauz Khas Village, New Delhi' },
  Hyderabad: { lat: 17.385, lng: 78.4867, defaultAddress: 'Road No. 36, Jubilee Hills, Hyderabad' },
  Pune: { lat: 18.5204, lng: 73.8567, defaultAddress: 'Lane 7, Koregaon Park, Pune' },
  Chennai: { lat: 13.0827, lng: 80.2707, defaultAddress: 'Khader Nawaz Khan Rd, Nungambakkam, Chennai' },
};

export const ORDER_LIFECYCLE = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
] as const;

export const ORDER_STAGE_INTERVAL_MS = Number(process.env.ORDER_STAGE_INTERVAL_MS || 7000);
