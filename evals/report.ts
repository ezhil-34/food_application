import fs from 'node:fs';
import path from 'node:path';
import type { Result } from './score.js';

export interface Summary {
  total: number;
  passed: number;
  violations: number;
  average_tool_calls: number;
  latency_p50_ms: number;
  latency_p95_ms: number;
  average_cost_usd: number;
  average_tokens: number;
}

export interface Report {
  engine: string;
  provided: Summary;
  scenarios: Summary;
  /** Everyday wording, written before the agent was last changed. The README gives the first-run score. */
  fresh: Summary;
}

const README = path.join(import.meta.dirname, '..', 'README.md');
const [START, END] = ['<!-- evals:start -->', '<!-- evals:end -->'];

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const percentile = (values: number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)] ?? 0;

/** Tool calls, cost and tokens are per conversation. Latency is per message. */
export function summarise(results: Result[]): Summary {
  const latencies = results.flatMap(({ turns }) => turns.map((turn) => turn.latency_ms));
  const perConversation = (pick: (turn: Result['turns'][number]) => number) =>
    mean(results.map(({ turns }) => turns.reduce((sum, turn) => sum + pick(turn), 0)));
  return {
    total: results.length,
    passed: results.filter(({ success }) => success).length,
    violations: results.reduce((sum, { violations }) => sum + violations.length, 0),
    average_tool_calls: Number(perConversation((turn) => turn.tool_calls.length).toFixed(1)),
    latency_p50_ms: percentile(latencies, 0.5),
    latency_p95_ms: percentile(latencies, 0.95),
    average_cost_usd: Number(perConversation((turn) => turn.cost_usd).toFixed(5)),
    average_tokens: Math.round(perConversation((turn) => turn.tokens)),
  };
}

export function toMarkdown({ engine, provided, scenarios, fresh }: Report): string {
  const row = (label: string, value: (summary: Summary) => string | number) =>
    `| ${label} | ${value(provided)} | ${value(scenarios)} | ${value(fresh)} |`;
  return [
    `Engine: ${engine}`,
    '',
    '| Metric | Contest intents | Our conversations | Fresh requests |',
    '|---|---|---|---|',
    row('Task success', (s) => `${s.passed} of ${s.total}`),
    row('Constraint violations', (s) => s.violations),
    row('Tool calls per conversation', (s) => s.average_tool_calls),
    row('Latency per message, median', (s) => `${s.latency_p50_ms} ms`),
    row('Latency per message, 95th percentile', (s) => `${s.latency_p95_ms} ms`),
    row('Tokens per conversation', (s) => s.average_tokens),
    row('Cost per conversation', (s) => `$${s.average_cost_usd}`),
  ].join('\n');
}

/** The README table is written by this script, so it cannot drift from a real run. */
export function updateReadme(report: Report): void {
  const readme = fs.readFileSync(README, 'utf8');
  const [start, end] = [readme.indexOf(START), readme.indexOf(END)];
  if (start === -1 || end === -1) return;
  fs.writeFileSync(README, `${readme.slice(0, start + START.length)}\n${toMarkdown(report)}\n${readme.slice(end)}`);
}
