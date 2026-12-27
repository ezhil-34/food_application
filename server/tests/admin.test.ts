import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { config } from '../src/config.js';
import { signedInviteCode } from '../src/services/invites.js';
import { startServer } from './helpers.js';

let app: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  app = await startServer();
});
after(() => app.close());

const admin = (method: string, path: string, body?: object, token = config.ADMIN_KEY!) =>
  app.call(method, `/api/admin${path}`, { token, ...(body ? { body } : {}) });
const invite = async (restaurant_id: string) => (await admin('POST', '/invites', { restaurant_id })).json;

let counter = 0;
const join = async (restaurant_id: string, invite_code: string) => {
  const body = { email: `a${++counter}@example.test`, password: 'long enough', name: 'Ravi' };
  const { status, json } = await app.call('POST', '/api/auth/signup', {
    body: { ...body, partner: { restaurant_id, invite_code } },
  });
  return { status, code: json.code, user: json.user };
};

describe('admin invites', () => {
  it('need the admin key, and a user session is not one', async () => {
    const body = { restaurant_id: 'R001' };
    assert.equal((await app.call('POST', '/api/admin/invites', { body })).status, 401);
    assert.equal((await admin('POST', '/invites', body, 'wrong')).json.code, 'WRONG_ADMIN_KEY');
    assert.equal((await admin('GET', '/overview', undefined, await app.token())).status, 401);
    const key = config.ADMIN_KEY;
    config.ADMIN_KEY = undefined;
    assert.equal((await admin('POST', '/invites', body, '')).json.code, 'ADMIN_DISABLED');
    config.ADMIN_KEY = key;
  });

  it('open one kitchen, once', async () => {
    const { code, invite: made } = await invite('R010');
    assert.equal(made.status, 'active');
    assert.equal((await join('R011', code)).code, 'INVALID_INVITE');
    const first = await join('R010', ` ${code} `);
    assert.equal(first.user.restaurant_id, 'R010');
    assert.equal((await join('R010', code)).code, 'INVITE_USED');

    const { json, text } = await admin('GET', '/overview');
    assert.equal(json.invites.find((i: { id: string }) => i.id === made.id).status, 'used');
    assert.equal(json.restaurants.find((r: { id: string }) => r.id === 'R010').has_partner, true);
    assert.ok(!text.includes(code));
    assert.ok(!JSON.stringify(await app.services.store.find('partner_invites', {})).includes(code));
    assert.equal((await admin('DELETE', `/invites/${made.id}`)).json.code, 'INVITE_USED');
  });

  it('are spent by one of several people racing for them', async () => {
    const { code } = await invite('R012');
    const results = await Promise.all([1, 2, 3, 4].map(() => join('R012', code)));
    assert.equal(results.filter(({ status }) => status === 200).length, 1);
  });

  it('survive a sign-up that fails', async () => {
    const { code } = await invite('R014');
    const body = { email: 'same@example.test', password: 'long enough', name: 'Ravi' };
    assert.equal((await app.call('POST', '/api/auth/signup', { body })).status, 200);
    const partner = { restaurant_id: 'R014', invite_code: code };
    assert.equal((await app.call('POST', '/api/auth/signup', { body: { ...body, partner } })).json.code, 'EMAIL_TAKEN');
    assert.equal((await join('R014', code)).status, 200);
  });

  it('stop working when revoked or expired', async (t) => {
    const revoked = await invite('R015');
    assert.equal((await admin('DELETE', `/invites/${revoked.invite.id}`)).status, 204);
    assert.equal((await join('R015', revoked.code)).code, 'INVALID_INVITE');
    const late = await invite('R015');
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + config.INVITE_TTL_MS + 1 });
    assert.equal((await join('R015', late.code)).code, 'INVITE_EXPIRED');
  });

  it('refuse an unknown restaurant', async () =>
    assert.equal((await admin('POST', '/invites', { restaurant_id: 'R999' })).status, 404));

  it('leave older permanent codes working only while their secret is set', async () => {
    const signed = signedInviteCode('R016')!;
    assert.equal((await join('R016', signed)).status, 200);
    const secret = config.PARTNER_INVITE_SECRET;
    config.PARTNER_INVITE_SECRET = undefined;
    assert.equal((await join('R016', signed)).code, 'INVALID_INVITE');
    config.PARTNER_INVITE_SECRET = secret;
  });
});
