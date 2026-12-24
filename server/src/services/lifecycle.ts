import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import type { Order, OrderStatus } from '../types.js';
import type { EventBus } from './events.js';
import { nextStage, type OrderService } from './orders.js';

const TICK_MS = 1000;

/**
 * Moves orders along on a timer. Active orders are tracked in memory from order
 * events, so an idle server does not poll the database.
 */
export class LifecycleSimulator {
  private readonly due = new Map<string, { at: number; next: OrderStatus }>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly orders: OrderService,
    private readonly bus: EventBus,
    private readonly stageMs = config.ORDER_STAGE_INTERVAL_MS,
  ) {}

  private readonly schedule = (order: Order) => {
    const next = nextStage(order.status);
    if (next) this.due.set(order.id, { at: Date.parse(order.updated_at) + this.stageMs, next });
    else this.due.delete(order.id);
  };

  async start(): Promise<void> {
    if (this.timer) return;
    this.bus.on('order', this.schedule);
    (await this.orders.listActive()).forEach(this.schedule);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  async tick(now = Date.now()): Promise<void> {
    const ready = [...this.due].filter(([, entry]) => entry.at <= now);
    await Promise.all(
      ready.map(async ([id, { next }]) => {
        this.due.delete(id);
        try {
          await this.orders.transition(id, next);
        } catch (error) {
          // Someone else moved or cancelled the order first; their event reschedules it.
          if (error instanceof AppError) return;
          console.error(`Could not advance order ${id}, will retry:`, error);
          this.due.set(id, { at: now + this.stageMs, next });
        }
      }),
    );
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.bus.off('order', this.schedule);
  }
}
