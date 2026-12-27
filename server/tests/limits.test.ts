import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';

let app: Awaited<ReturnType<typeof import('./helpers.js').startServer>>;
before(async () => {
  process.env.RATE_LIMIT_ENABLED = 'true';
  app = await (await import('./helpers.js')).startServer();
});
after(() => app.close());

it('slows down password guessing', async () => {
  const guess = () =>
    app.call('POST', '/api/auth/login', { body: { email: 'a@example.test', password: 'wrong wrong' } });
  const statuses = (await Promise.all(Array.from({ length: 24 }, guess))).map(({ status }) => status);
  assert.equal(statuses.filter((status) => status === 401).length, 20);
  assert.equal(statuses.filter((status) => status === 429).length, 4);
});

it('limits chat per person, not per network', async () => {
  const [busy, calm] = [await app.token(), await app.token()];
  const ask = (token: string) => app.call('POST', '/api/chat', { token, body: { message: 'hello' } });
  const statuses: number[] = [];
  for (let i = 0; i < 31; i++) statuses.push((await ask(busy)).status);
  assert.equal(statuses.at(-1), 429);
  assert.equal((await ask(calm)).status, 200);
});

it('slows down guessing the admin key, but not using it', async () => {
  const open = (token: string) => app.call('GET', '/api/admin/overview', { token });
  for (let i = 0; i < 12; i++) assert.equal((await open(process.env.ADMIN_KEY!)).status, 200);
  const statuses: number[] = [];
  for (let i = 0; i < 12; i++) statuses.push((await open('wrong')).status);
  assert.deepEqual([statuses.filter((s) => s === 401).length, statuses.filter((s) => s === 429).length], [10, 2]);
});
