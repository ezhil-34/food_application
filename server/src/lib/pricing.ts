import { config } from '../config.js';

export interface Bill {
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
}

export function billFor(subtotal: number): Bill {
  if (subtotal <= 0) return { subtotal: 0, delivery_fee: 0, taxes: 0, total: 0 };
  const taxes = Math.round(subtotal * config.TAX_RATE);
  return { subtotal, delivery_fee: config.DELIVERY_FEE, taxes, total: subtotal + config.DELIVERY_FEE + taxes };
}

export const isHighValue = (total: number) => total > config.HIGH_VALUE_THRESHOLD;

export const rupees = (amount: number) => `₹${amount.toLocaleString('en-IN')}`;
