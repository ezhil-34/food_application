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
  /** Messages the built-in planner answered. With a model configured, each one is a model failure. */
  planner_replies: number;
  model_replies: number;
}

export interface Report {
  engine: string;
  provided: Summary;
  scenarios: Summary;
  /** Everyday wording, written before the agent was last changed. The README gives the first-run score. */
  fresh: Summary;
}

const README = path.join(import.meta.dirname, '..', 'README.md');
const PLANNER = 'built-in planner';
/** The planner and the model each have their own table in the README. */
const markersFor = (engine: string) =>
  engine === PLANNER
    ? ['<!-- evals:start -->', '<!-- evals:end -->']
    : ['<!-- evals:model:start -->', '<!-- evals:model:end -->'];

const sections = ({ provided, scenarios, fresh }: Report) =>
  [
    { title: 'Contest intents', summary: provided },
    { title: 'Our conversations', summary: scenarios },
    { title: 'Fresh requests', summary: fresh },
  ].filter(({ summary }) => summary.total > 0);

/** Messages the model should have answered but did not. Scores with any of these are not the model's own. */
export const modelFailures = (report: Report) =>
  report.engine === PLANNER ? 0 : sections(report).reduce((sum, { summary }) => sum + summary.planner_replies, 0);

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const percentile = (values: number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)] ?? 0;

/** Tool calls, cost and tokens are per conversation. Latency is per message. */
export function summarise(results: Result[]): Summary {
  const latencies = results.flatMap(({ turns }) => turns.map((turn) => turn.latency_ms));
  const perConversation = (pick: (turn: Result['turns'][number]) => number) =>
    mean(results.map(({ turns }) => turns.reduce((sum, turn) => sum + pick(turn), 0)));
  const answeredBy = (engine: string) =>
    results.flatMap(({ turns }) => turns).filter((turn) => turn.engine === engine).length;
  return {
    planner_replies: answeredBy('planner'),
    model_replies: answeredBy('llm'),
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

export function toMarkdown(report: Report): string {
  const { engine } = report;
  const columns = sections(report);
  const failures = modelFailures(report);
  const row = (label: string, value: (summary: Summary) => string | number) =>
    `| ${label} | ${columns.map(({ summary }) => value(summary)).join(' | ')} |`;
  return [
    `Engine: ${engine}`,
    ...(failures > 0
      ? ['', `**Not a clean run:** the model failed on ${failures} messages and the planner answered them instead.`]
      : []),
    '',
    `| Metric | ${columns.map(({ title }) => title).join(' | ')} |`,
    `|---|${columns.map(() => '---|').join('')}`,
    row('Task success', (s) => `${s.passed} of ${s.total}`),
    row('Constraint violations', (s) => s.violations),
    row('Tool calls per conversation', (s) => s.average_tool_calls),
    ...(engine === PLANNER
      ? []
      : [row('Messages answered by the model / by the planner', (s) => `${s.model_replies} / ${s.planner_replies}`)]),
    row('Latency per message, median', (s) => `${s.latency_p50_ms} ms`),
    row('Latency per message, 95th percentile', (s) => `${s.latency_p95_ms} ms`),
    row('Tokens per conversation', (s) => s.average_tokens),
    row('Cost per conversation', (s) => `$${s.average_cost_usd}`),
  ].join('\n');
}

/** The README table is written by this script, so it cannot drift from a real run. */
export function updateReadme(report: Report): void {
  const [START, END] = markersFor(report.engine) as [string, string];
  const readme = fs.readFileSync(README, 'utf8');
  const [start, end] = [readme.indexOf(START), readme.indexOf(END)];
  if (start === -1 || end === -1) return;
  fs.writeFileSync(README, `${readme.slice(0, start + START.length)}\n${toMarkdown(report)}\n${readme.slice(end)}`);
}
