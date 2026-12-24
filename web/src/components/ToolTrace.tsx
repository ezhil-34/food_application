import { Check, ChevronRight, LoaderCircle, X } from 'lucide-react';
import { useSession } from '../lib/session';
import type { ToolCallTrace } from '../lib/types';

export type LiveCall = { id: string; tool: string; done?: ToolCallTrace };

const argsOf = (args: Record<string, unknown>) =>
  Object.entries(args)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(', ');

const formatDuration = (ms: number) =>
  ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`;

/** What Genie actually did: every MCP call, with its arguments, result and time. */
export function ToolTrace({ calls, live }: { calls: LiveCall[]; live?: boolean }) {
  const { meta } = useSession();
  if (calls.length === 0) return null;
  const titleOf = (tool: string) => meta.tools.find(({ name }) => name === tool)?.title ?? tool;
  const steps = [...new Set(calls.map(({ tool }) => titleOf(tool)))].join(', ');
  const total = calls.reduce((sum, { done }) => sum + (done?.duration_ms ?? 0), 0);

  return (
    <details open={live || undefined} className="group text-[0.95rem] text-ink-2">
      <summary className="inline-flex list-none items-center gap-1.5 hover:text-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight size={15} className="transition-transform group-open:rotate-90" aria-hidden />
        {live ? 'Working' : steps}
        {!live && <span className="whitespace-nowrap text-[0.86rem]">({formatDuration(total)})</span>}
      </summary>
      <ol className="mt-1.5 space-y-1.5 border-l-2 border-line pl-3">
        {calls.map(({ id, tool, done }) => (
          <li key={id} className="flex gap-2">
            <span className="mt-1 shrink-0">
              {!done ? (
                <LoaderCircle size={14} className="animate-spin" aria-label="Running" />
              ) : done.ok ? (
                <Check size={14} className="text-leaf" aria-label="Worked" />
              ) : (
                <X size={14} className="text-chilli" aria-label="Refused" />
              )}
            </span>
            <span className="min-w-0">
              <span className="text-ink">{titleOf(tool)}</span>
              {done && <span>: {done.summary}</span>}
              {done && Object.keys(done.args).length > 0 && (
                <code className="block truncate font-mono text-[0.8rem]" title={argsOf(done.args)}>
                  {tool}({argsOf(done.args)})
                </code>
              )}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}
