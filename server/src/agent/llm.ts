import { config } from '../config.js';
import type { LlmProvider, UserLlmConfig } from '../types.js';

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

interface ResolvedTarget {
  protocol: 'openai' | 'anthropic';
  baseUrl: string;
  apiKey: string;
  model: string;
  rateLimited: boolean;
}

const PROVIDER_DEFAULTS: Record<
  Exclude<LlmProvider, 'custom'>,
  { protocol: 'openai' | 'anthropic'; baseUrl: string; model: string }
> = {
  gemini: {
    protocol: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
  },
  claude: {
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-20250514',
  },
  openrouter: {
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'google/gemini-2.5-flash',
  },
  groq: {
    protocol: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
  },
  openai: {
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
};

function validateCustomUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LlmError('Custom LLM base URL is not a valid URL.');
  }
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal && config.NODE_ENV !== 'production')) {
    throw new LlmError('Custom LLM base URL must use https://.');
  }
  return raw.replace(/\/$/, '');
}

function resolveTarget(override?: UserLlmConfig): ResolvedTarget {
  if (!override) {
    return {
      protocol: 'openai',
      baseUrl: config.LLM_BASE_URL!.replace(/\/$/, ''),
      apiKey: config.LLM_API_KEY!,
      model: config.LLM_MODEL!,
      rateLimited: true,
    };
  }
  const apiKey = override.apiKey.trim();
  if (!apiKey) throw new LlmError('API key is empty.');
  if (override.provider === 'custom') {
    if (!override.baseUrl?.trim()) throw new LlmError('Custom provider requires a base URL.');
    if (!override.model?.trim()) throw new LlmError('Custom provider requires a model name.');
    return {
      protocol: 'openai',
      baseUrl: validateCustomUrl(override.baseUrl.trim()),
      apiKey,
      model: override.model.trim(),
      rateLimited: false,
    };
  }
  const preset = PROVIDER_DEFAULTS[override.provider];
  return {
    protocol: preset.protocol,
    baseUrl: override.baseUrl?.trim() ? validateCustomUrl(override.baseUrl.trim()) : preset.baseUrl,
    apiKey,
    model: override.model?.trim() || preset.model,
    rateLimited: false,
  };
}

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

async function* serverEvents<T = Chunk>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  let buffer = '';
  for await (const text of body.pipeThrough(new TextDecoderStream())) {
    buffer += text;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const data = line.startsWith('data:') ? line.slice(5).trim() : '';
      if (data && data !== '[DONE]') yield JSON.parse(data) as T;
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

async function fetchWithRetry(url: string, init: RequestInit, rateLimited: boolean): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    if (rateLimited) await waitInLine();
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(config.LLM_TIMEOUT_MS) });
    if (response.ok && response.body) return response;
    await response.body?.cancel();
    if (attempt > 1 || !RETRYABLE.has(response.status))
      throw new LlmError(`Model request failed with status ${response.status}.`);
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
}

async function completeOpenAI(
  target: ResolvedTarget,
  messages: LlmMessage[],
  tools: LlmTool[],
  onText: (text: string) => void,
) {
  const usage: LlmUsage = { input_tokens: 0, output_tokens: 0 };
  const calls: LlmToolCall[] = [];
  let content = '';

  const response = await fetchWithRetry(
    `${target.baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${target.apiKey}` },
      body: JSON.stringify({
        model: target.model,
        messages,
        tools,
        temperature: 0.2,
        stream: true,
        stream_options: { include_usage: true },
      }),
    },
    target.rateLimited,
  );
  for await (const chunk of serverEvents<Chunk>(response.body!)) {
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

interface AnthropicEvent {
  type: string;
  index?: number;
  message?: { usage?: { input_tokens?: number } };
  content_block?: { type: string; id?: string; name?: string };
  delta?: { type: string; text?: string; partial_json?: string };
  usage?: { output_tokens?: number };
}

type AnthropicMessage = {
  role: 'user' | 'assistant';
  content: string | Array<Record<string, unknown>>;
};

function toAnthropicMessages(messages: LlmMessage[]): { system: string; converted: AnthropicMessage[] } {
  const systemParts: string[] = [];
  const converted: AnthropicMessage[] = [];
  for (const msg of messages) {
    if (msg.role === 'system') {
      systemParts.push(msg.content);
      continue;
    }
    if (msg.role === 'user') {
      converted.push({ role: 'user', content: msg.content });
      continue;
    }
    if (msg.role === 'assistant') {
      const blocks: Array<Record<string, unknown>> = [];
      if (msg.content) blocks.push({ type: 'text', text: msg.content });
      for (const call of msg.tool_calls ?? []) {
        let input: unknown = {};
        try {
          input = JSON.parse(call.function.arguments || '{}');
        } catch {
          input = {};
        }
        blocks.push({ type: 'tool_use', id: call.id, name: call.function.name, input });
      }
      converted.push({ role: 'assistant', content: blocks.length ? blocks : '' });
      continue;
    }
    if (msg.role !== 'tool') continue;
    const block = { type: 'tool_result', tool_use_id: msg.tool_call_id, content: msg.content };
    const last = converted.at(-1);
    if (last?.role === 'user' && Array.isArray(last.content)) last.content.push(block);
    else converted.push({ role: 'user', content: [block] });
  }
  return { system: systemParts.join('\n\n'), converted };
}

async function completeAnthropic(
  target: ResolvedTarget,
  messages: LlmMessage[],
  tools: LlmTool[],
  onText: (text: string) => void,
) {
  const usage: LlmUsage = { input_tokens: 0, output_tokens: 0 };
  const calls = new Map<number, LlmToolCall>();
  let content = '';
  const { system, converted } = toAnthropicMessages(messages);

  const response = await fetchWithRetry(
    `${target.baseUrl}/messages`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': target.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: target.model,
        max_tokens: 1024,
        ...(system ? { system } : {}),
        messages: converted,
        tools: tools.map(({ function: fn }) => ({
          name: fn.name,
          description: fn.description,
          input_schema: fn.parameters,
        })),
        temperature: 0.2,
        stream: true,
      }),
    },
    target.rateLimited,
  );
  for await (const event of serverEvents<AnthropicEvent>(response.body!)) {
    if (event.type === 'message_start' && event.message?.usage?.input_tokens) {
      usage.input_tokens = event.message.usage.input_tokens;
    }
    if (event.type === 'message_delta' && event.usage?.output_tokens) {
      usage.output_tokens = event.usage.output_tokens;
    }
    if (event.type === 'content_block_start' && event.content_block?.type === 'tool_use') {
      calls.set(event.index ?? calls.size, {
        id: event.content_block.id ?? `call_${calls.size}`,
        type: 'function',
        function: { name: event.content_block.name ?? '', arguments: '' },
      });
    }
    if (event.type === 'content_block_delta' && event.delta) {
      if (event.delta.type === 'text_delta' && event.delta.text) {
        content += event.delta.text;
        onText(event.delta.text);
      }
      if (event.delta.type === 'input_json_delta' && event.delta.partial_json && event.index !== undefined) {
        const call = calls.get(event.index);
        if (call) call.function.arguments += event.delta.partial_json;
      }
    }
  }
  const toolCalls = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => call);
  return { content, toolCalls, usage };
}

/** One streamed completion against any OpenAI-compatible or Anthropic Messages endpoint. */
export async function complete(
  messages: LlmMessage[],
  tools: LlmTool[],
  onText: (text: string) => void,
  override?: UserLlmConfig,
) {
  const target = resolveTarget(override);
  return target.protocol === 'anthropic'
    ? completeAnthropic(target, messages, tools, onText)
    : completeOpenAI(target, messages, tools, onText);
}
