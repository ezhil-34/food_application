import { Eye, EyeOff, KeyRound, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import type { LlmProvider, UserLlmConfig } from '../lib/types';

const STORAGE_KEY = 'twiggy.llm';

interface ProviderMeta {
  id: LlmProvider;
  label: string;
  defaultModel: string;
  keyPlaceholder: string;
  hint: string;
}

export const LLM_PROVIDER_OPTIONS: ProviderMeta[] = [
  {
    id: 'gemini',
    label: 'Gemini',
    defaultModel: 'gemini-2.5-flash',
    keyPlaceholder: 'AIza…',
    hint: 'Google AI Studio API key',
  },
  {
    id: 'claude',
    label: 'Claude',
    defaultModel: 'claude-sonnet-4-20250514',
    keyPlaceholder: 'sk-ant-…',
    hint: 'Anthropic API key',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultModel: 'google/gemini-2.5-flash',
    keyPlaceholder: 'sk-or-…',
    hint: 'OpenRouter API key (any tool-calling model)',
  },
  {
    id: 'groq',
    label: 'Groq',
    defaultModel: 'llama-3.3-70b-versatile',
    keyPlaceholder: 'gsk_…',
    hint: 'Groq Cloud API key',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    keyPlaceholder: 'sk-…',
    hint: 'OpenAI API key',
  },
  {
    id: 'custom',
    label: 'Custom',
    defaultModel: '',
    keyPlaceholder: 'API key…',
    hint: 'Any OpenAI-compatible endpoint with tool calling',
  },
];

export function loadLlmConfig(): UserLlmConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserLlmConfig>;
    if (!parsed.provider || !parsed.apiKey?.trim()) return null;
    return {
      provider: parsed.provider,
      apiKey: parsed.apiKey.trim(),
      ...(parsed.model?.trim() ? { model: parsed.model.trim() } : {}),
      ...(parsed.baseUrl?.trim() ? { baseUrl: parsed.baseUrl.trim() } : {}),
    };
  } catch {
    return null;
  }
}

export function saveLlmConfig(config: UserLlmConfig | null): void {
  try {
    if (!config) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota / privacy mode failures.
  }
}

export function providerLabel(provider: LlmProvider): string {
  return LLM_PROVIDER_OPTIONS.find((item) => item.id === provider)?.label ?? provider;
}

interface Props {
  value: UserLlmConfig | null;
  serverDefaultModel: string | null;
  onChange: (next: UserLlmConfig | null) => void;
  onClose: () => void;
}

export function LlmSettings({ value, serverDefaultModel, onChange, onClose }: Props) {
  const [provider, setProvider] = useState<LlmProvider>(value?.provider ?? 'gemini');
  const [apiKey, setApiKey] = useState(value?.apiKey ?? '');
  const [model, setModel] = useState(value?.model ?? '');
  const [baseUrl, setBaseUrl] = useState(value?.baseUrl ?? '');
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const meta = LLM_PROVIDER_OPTIONS.find((item) => item.id === provider)!;

  function handleSave(event: React.FormEvent) {
    event.preventDefault();
    const trimmedKey = apiKey.trim();
    if (!trimmedKey) {
      setError('Paste an API key, or choose "Use local planner".');
      return;
    }
    if (provider === 'custom') {
      if (!baseUrl.trim()) {
        setError('Enter the base URL for your custom endpoint.');
        return;
      }
      if (!model.trim()) {
        setError('Enter the model name for your custom endpoint.');
        return;
      }
    }
    setError(null);
    onChange({
      provider,
      apiKey: trimmedKey,
      ...(model.trim() ? { model: model.trim() } : {}),
      ...(provider === 'custom' && baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
    });
    onClose();
  }

  function handleUseLocal() {
    setApiKey('');
    setModel('');
    setBaseUrl('');
    setError(null);
    onChange(null);
    onClose();
  }

  return (
    <div className="mb-3 rounded-lg border-2 border-line bg-paper p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="label flex items-center gap-2 text-base">
            <Sparkles size={16} aria-hidden />
            Assistant Model & API Key
          </h2>
          <p className="mt-0.5 text-[0.95rem] text-ink-2">
            Use your own LLM API key with Twiggy&apos;s MCP tools, or leave empty to use the{' '}
            {serverDefaultModel ? `server default (${serverDefaultModel})` : 'local built-in planner'}. Your key stays
            in this browser and is never saved on the server.
          </p>
        </div>
        <button type="button" className="btn btn-sm shrink-0 p-1.5" onClick={onClose} aria-label="Close model settings">
          <X size={16} aria-hidden />
        </button>
      </div>

      <form onSubmit={handleSave} className="mt-4 space-y-3">
        <div>
          <span className="label block text-sm">Provider</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {LLM_PROVIDER_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={provider === option.id ? 'btn btn-sm btn-ink' : 'btn btn-sm'}
                onClick={() => {
                  setProvider(option.id);
                  setError(null);
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label text-sm">
              API key <span className="font-normal text-ink-2">({meta.hint})</span>
            </span>
            <div className="mt-1 flex items-center gap-1.5 rounded border-2 border-line bg-ground px-2.5 py-1.5 focus-within:border-peacock">
              <KeyRound size={15} className="shrink-0 text-ink-2" aria-hidden />
              <input
                type={reveal ? 'text' : 'password'}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={meta.keyPlaceholder}
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 grow bg-transparent text-[0.95rem] outline-none placeholder:text-ink-2"
              />
              <button
                type="button"
                onClick={() => setReveal((current) => !current)}
                className="text-ink-2 hover:text-ink"
                aria-label={reveal ? 'Hide API key' : 'Show API key'}
              >
                {reveal ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
              </button>
            </div>
          </label>

          <label className="block">
            <span className="label text-sm">
              Model <span className="font-normal text-ink-2">{meta.defaultModel ? `(optional)` : '(required)'}</span>
            </span>
            <input
              type="text"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder={meta.defaultModel || 'e.g. gpt-4o-mini'}
              autoComplete="off"
              className="mt-1 w-full rounded border-2 border-line bg-ground px-2.5 py-1.5 text-[0.95rem] outline-none placeholder:text-ink-2 focus:border-peacock"
            />
          </label>
        </div>

        {provider === 'custom' && (
          <label className="block">
            <span className="label text-sm">Base URL</span>
            <input
              type="url"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder="https://your-provider.example.com/v1"
              autoComplete="off"
              className="mt-1 w-full rounded border-2 border-line bg-ground px-2.5 py-1.5 text-[0.95rem] outline-none placeholder:text-ink-2 focus:border-peacock"
            />
          </label>
        )}

        {error && (
          <p role="alert" className="text-[0.95rem] text-chilli">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="submit" className="btn btn-sm btn-go">
            Use {meta.label}
          </button>
          <button type="button" className="btn btn-sm" onClick={handleUseLocal}>
            {value ? 'Remove key & use local' : 'Use local planner'}
          </button>
        </div>
      </form>
    </div>
  );
}
