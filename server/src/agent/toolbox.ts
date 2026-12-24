import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../mcp/server.js';
import { tools, type ToolInput, type ToolName, type ToolOutput } from '../mcp/tools.js';
import type { Services } from '../services/index.js';
import type { CartView, Order, OrderPreview, ToolCallTrace, User } from '../types.js';

export type Emit = (event: string, data: unknown) => void;

export type ToolResult<T> = { ok: true; data: T } | { ok: false; code: string; message: string; detail?: string };

const isTool = (name: string): name is ToolName => name in tools;

/**
 * Genie's hands. It talks to the same MCP server external assistants use, over an
 * in-process transport, so every schema and guardrail applies to Genie as well.
 */
export class Toolbox {
  readonly calls: ToolCallTrace[] = [];
  preview: OrderPreview | null = null;
  order: Order | null = null;
  cartChanged = false;

  private constructor(
    private readonly client: Client,
    private readonly emit: Emit,
  ) {}

  static async open(services: Services, user: User, emit: Emit): Promise<Toolbox> {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'genie', version: '1.0.0' });
    await createMcpServer(services, user).connect(serverSide);
    await client.connect(clientSide);
    return new Toolbox(client, emit);
  }

  async definitions() {
    return (await this.client.listTools()).tools;
  }

  async call<N extends ToolName>(name: N, args: ToolInput<N>): Promise<ToolResult<ToolOutput<N>>> {
    return (await this.callByName(name, args)) as ToolResult<ToolOutput<N>>;
  }

  async callByName(name: string, args: Record<string, unknown>): Promise<ToolResult<unknown>> {
    const id = `call_${this.calls.length + 1}`;
    const started = performance.now();
    this.emit('tool_start', { id, tool: name, args });

    const result = await this.request(name, args);
    if (result.ok) this.remember(name, result.data);

    const trace: ToolCallTrace = {
      id,
      tool: name,
      args,
      ok: result.ok,
      summary:
        result.ok && isTool(name) ? tools[name].summarise(result.data as never) : result.ok ? '' : result.message,
      duration_ms: Math.round((performance.now() - started) * 10) / 10,
    };
    this.calls.push(trace);
    this.emit('tool_end', trace);
    return result;
  }

  private async request(name: string, args: Record<string, unknown>): Promise<ToolResult<unknown>> {
    const response = await this.client.callTool({ name, arguments: args });
    if (!response.isError) return { ok: true, data: response.structuredContent };
    const [block] = response.content as Array<{ type: string; text?: string }>;
    try {
      const { code, error } = JSON.parse(block?.text ?? '') as { code: string; error: string };
      return { ok: false, code, message: error };
    } catch {
      // Schema errors help a model correct its call, but mean nothing to the person reading the chat.
      const message = "I couldn't work that one out. Could you put it another way?";
      return { ok: false, code: 'INVALID_ARGUMENTS', message, ...(block?.text ? { detail: block.text } : {}) };
    }
  }

  private remember(name: string, data: unknown): void {
    if (name === 'add_to_cart' || name === 'update_cart_item') {
      this.cartChanged = true;
      this.preview = null;
      this.emit('cart', (data as { cart: CartView }).cart);
    } else if (name === 'preview_order') {
      this.preview = data as OrderPreview;
      this.emit('cart', this.preview.cart);
      this.emit('preview', this.preview);
    } else if (name === 'place_order' || name === 'cancel_order' || name === 'track_order') {
      this.order = data as Order;
      this.emit('order', this.order);
    }
  }

  close(): Promise<void> {
    return this.client.close();
  }
}
