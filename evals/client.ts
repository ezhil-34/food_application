import type { Fees, Line, Profile } from './dataset.js';

export interface ToolCall {
  tool: string;
  ok: boolean;
}

export interface Turn {
  said: string;
  reply: string;
  kind: 'question' | 'preview' | 'placed' | 'refusal' | 'info';
  engine: string;
  previewed: Line[];
  total: number | null;
  offered: string[];
  placed: { id: string; status: string; total: number; eta_minutes: number; lines: Line[] } | null;
  tool_calls: ToolCall[];
  latency_ms: number;
  cost_usd: number;
  tokens: number;
}

export interface Meta extends Fees {
  high_value_threshold: number;
  assistant: { engine: string; model: string | null };
}

const linesOf = (items: Line[]): Line[] => items.map(({ dish_id, quantity }) => ({ dish_id, quantity }));

/** Drives a running Twiggy server the way a user would: over HTTP, one message at a time. */
export class TwiggyClient {
  constructor(private readonly url: string) {}

  private async request<T>(method: string, path: string, token?: string, body?: unknown): Promise<T> {
    const response = await fetch(this.url + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`${method} ${path} returned ${response.status}: ${await response.text()}`);
    return (await response.json()) as T;
  }

  meta = () => this.request<Meta>('GET', '/api/meta');

  async signIn(profile: Profile): Promise<Session> {
    const { token } = await this.request<{ token: string }>('POST', '/api/eval/token', undefined, profile);
    return new Session((method, path, body) => this.request(method, path, token, body));
  }
}

export class Session {
  constructor(private readonly request: <T>(method: string, path: string, body?: unknown) => Promise<T>) {}

  async say(message: string): Promise<Turn> {
    const started = performance.now();
    const result = await this.request<any>('POST', '/api/chat', { message });
    const latency_ms = Math.round(performance.now() - started);
    return {
      said: message,
      reply: result.reply,
      kind: result.kind,
      engine: result.engine,
      previewed: linesOf(result.preview?.cart.items ?? []),
      total: result.preview?.cart.total ?? null,
      offered: result.options.map((option: { dish_id: string }) => option.dish_id),
      placed:
        result.kind === 'placed'
          ? {
              id: result.order.id,
              status: result.order.status,
              total: result.order.total,
              eta_minutes: result.order.eta_minutes,
              lines: linesOf(result.order.items),
            }
          : null,
      tool_calls: result.tool_calls.map(({ tool, ok }: ToolCall) => ({ tool, ok })),
      latency_ms,
      cost_usd: result.cost_usd,
      tokens: result.usage.input_tokens + result.usage.output_tokens,
    };
  }

  /** Read back from the API, so the score never relies on what Genie claims. */
  async state(): Promise<{ cart: Line[]; orders: Array<{ total: number; status: string; lines: Line[] }> }> {
    const [{ cart }, history] = await Promise.all([
      this.request<{ cart: { items: Line[] } }>('GET', '/api/cart'),
      this.request<{ orders: Array<{ total: number; status: string; items: Line[] }> }>('GET', '/api/orders'),
    ]);
    return {
      cart: linesOf(cart.items),
      orders: history.orders.map(({ total, status, items }) => ({ total, status, lines: linesOf(items) })),
    };
  }
}
