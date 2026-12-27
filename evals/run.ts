import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { TwiggyClient, type Meta } from './client.js';
import { intentsFile, readJson, RESULTS_DIR, type Topic } from './dataset.js';
import { modelFailures, summarise, toMarkdown, updateReadme } from './report.js';
import { scoreIntent, scoreScenario, type Intent, type Result, type Scenario } from './score.js';

const { values: options } = parseArgs({
  options: {
    url: { type: 'string', description: 'A running server. Without it, a fresh one starts in memory.' },
    only: { type: 'string', description: 'Comma-separated intent or scenario ids' },
    concurrency: { type: 'string', default: '8' },
    save: { type: 'boolean', default: false, description: 'Write evals/results and the README table' },
    verbose: { type: 'boolean', default: false },
  },
});

async function startLocalServer() {
  // Set before the config module loads, so a real .env can never point the evals at live data.
  Object.assign(process.env, { DATA_STORE: 'sqlite', SQLITE_PATH: ':memory:', RATE_LIMIT_ENABLED: 'false', PORT: '0' });
  const [{ createApp }, { createServices }, { openStore }] = await Promise.all([
    import('../server/src/app.js'),
    import('../server/src/services/index.js'),
    import('../server/src/store/index.js'),
  ]);
  const server = createApp(await createServices(await openStore())).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

async function inParallel<T>(jobs: Array<() => Promise<T>>, limit: number): Promise<T[]> {
  const results = new Array<T>(jobs.length);
  const queue = jobs.entries();
  await Promise.all(
    Array.from({ length: limit }, async () => {
      for (const [index, job] of queue) results[index] = await job();
    }),
  );
  return results;
}

const wanted = options.only ? new Set(options.only.split(',')) : null;
const chosen = <T extends { id: string | number }>(items: T[]) =>
  items.filter(({ id }) => !wanted || wanted.has(String(id)));

const here = import.meta.dirname;
const topics = readJson<Record<string, Topic>>(path.join(here, 'topics.json'));
const intents = chosen(readJson<Intent[]>(intentsFile));
const scenarios = chosen(readJson<Scenario[]>(path.join(here, 'scenarios.json')));
const fresh = chosen(readJson<Scenario[]>(path.join(here, 'fresh.json')));

const local = options.url ? null : await startLocalServer();
const client = new TwiggyClient(options.url ?? local!.url);
const meta: Meta = await client.meta();

const crashed =
  (id: string, request: string) =>
  (error: unknown): Result => ({
    id,
    request,
    outcome: 'error',
    success: false,
    failures: [error instanceof Error ? error.message : String(error)],
    violations: [],
    turns: [],
  });

const limit = Number(options.concurrency);
const runScenarios = (items: Scenario[]) =>
  inParallel(
    items.map((scenario) => async () => {
      const run = async () => scoreScenario(await client.signIn(scenario.profile), scenario, meta);
      return run().catch(crashed(scenario.id, scenario.name));
    }),
    limit,
  );
const [intentResults, scenarioResults, freshResults] = [
  await inParallel(
    intents.map((intent) => async () => {
      const run = async () => scoreIntent(await client.signIn(intent.profile), intent, topics[intent.text], meta);
      return run().catch(crashed(String(intent.id), intent.text));
    }),
    limit,
  ),
  await runScenarios(scenarios),
  await runScenarios(fresh),
];
local?.stop();

const report = {
  engine: meta.assistant.model ?? 'built-in planner',
  provided: summarise(intentResults),
  scenarios: summarise(scenarioResults),
  fresh: summarise(freshResults),
};
for (const result of [...intentResults, ...scenarioResults, ...freshResults]) {
  if (result.success && !options.verbose) continue;
  console.log(
    `\n${result.success ? 'ok  ' : 'FAIL'} ${result.id}  ${[...result.violations, ...result.failures].join('; ')}`,
  );
  for (const turn of result.turns) console.log(`   > ${turn.said}\n   < [${turn.kind}] ${turn.reply}`);
}
console.log(`\n${toMarkdown(report)}`);

if (options.save) {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const name = report.engine.replace(/[^\w.-]+/g, '-');
  fs.writeFileSync(
    path.join(RESULTS_DIR, `${name}.json`),
    `${JSON.stringify({ ...report, intents: intentResults, conversations: scenarioResults, fresh: freshResults }, null, 2)}\n`,
  );
  if (modelFailures(report) === 0) updateReadme(report);
  else console.log('\nThe README was left alone, because these scores are not all from the model.');
}
process.exitCode = report.provided.violations + report.scenarios.violations + report.fresh.violations > 0 ? 1 : 0;
