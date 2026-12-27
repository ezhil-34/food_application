import { config } from '../config.js';

export interface LlmToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
  /** Some providers attach fields (such as thought signatures) that must be sent back untouched. */
  [extra: string]: unknown;
}

export type LlmMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: LlmToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface LlmTool {
  type: 'function';
  function: { name: string; description: string; parameters: object };
}

export interface LlmUsage {
  input_tokens: number;
  output_tokens: number;
}

export class LlmError extends Error {}

interface Chunk {
  choices?: Array<{
    delta?: { content?: string | null; tool_calls?: Array<Partial<LlmToolCall> & { index?: number }> };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
}

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const RETRY_DELAY_MS = 800;

export const costOf = ({ input_tokens, output_tokens }: LlmUsage) =>
  (input_tokens * config.LLM_INPUT_PRICE_PER_M + output_tokens * config.LLM_OUTPUT_PRICE_PER_M) / 1_000_000;

async function* serverEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<Chunk> {
  let buffer = '';
  for await (const text of body.pipeThrough(new TextDecoderStream())) {
    buffer += text;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const data = line.startsWith('data:') ? line.slice(5).trim() : '';
      if (data && data !== '[DONE]') yield JSON.parse(data) as Chunk;
    }
  }
}

let nextTurn = 0;

/** Waits for this call's place in line, so a rate limit slows Genie down instead of failing it. */
async function waitInLine(): Promise<void> {
  if (config.LLM_MAX_PER_MINUTE === 0) return;
  const now = Date.now();
  const start = Math.max(now, nextTurn);
  nextTurn = start + 60_000 / config.LLM_MAX_PER_MINUTE;
  if (start > now) await new Promise((resolve) => setTimeout(resolve, start - now));
}

async function request(messages: LlmMessage[], tools: LlmTool[]): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    await waitInLine();
    const response = await fetch(`${config.LLM_BASE_URL!.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.LLM_API_KEY}` },
      body: JSON.stringify({
        model: config.LLM_MODEL,
        messages,
        tools,
        temperature: 0.2,
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal: AbortSignal.timeout(config.LLM_TIMEOUT_MS),
    });
    if (response.ok && response.body) return response;
    await response.body?.cancel();
    if (attempt > 1 || !RETRYABLE.has(response.status))
      throw new LlmError(`Model request failed with status ${response.status}.`);
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
}

/** One streamed completion against any OpenAI-compatible endpoint. */
export async function complete(messages: LlmMessage[], tools: LlmTool[], onText: (text: string) => void) {
  const usage: LlmUsage = { input_tokens: 0, output_tokens: 0 };
  const calls: LlmToolCall[] = [];
  let content = '';

  const response = await request(messages, tools);
  for await (const chunk of serverEvents(response.body!)) {
    if (chunk.usage) {
      usage.input_tokens = chunk.usage.prompt_tokens ?? 0;
      usage.output_tokens = chunk.usage.completion_tokens ?? 0;
    }
    const delta = chunk.choices?.[0]?.delta;
    if (delta?.content) {
      content += delta.content;
      onText(delta.content);
    }
    for (const part of delta?.tool_calls ?? []) {
      const { index = calls.length, function: fn, ...extra } = part;
      const call = (calls[index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
      Object.assign(call, Object.fromEntries(Object.entries(extra).filter(([, value]) => value)));
      call.function.name += fn?.name ?? '';
      call.function.arguments += fn?.arguments ?? '';
    }
  }
  const toolCalls = calls.filter(Boolean).map((call, index) => ({ ...call, id: call.id || `call_${index}` }));
  return { content, toolCalls, usage };
}
