import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/app.js';
import type { ProfileInput } from '../src/services/accounts.js';
import { createServices, type Services } from '../src/services/index.js';
import { SqliteStore } from '../src/store/sqlite.js';
import type { User } from '../src/types.js';

export const freshServices = () => createServices(new SqliteStore(':memory:'));

export const makeUser = (services: Services, profile: ProfileInput = {}): Promise<User> =>
  services.accounts.createSandboxUser({ diet: 'nonveg', city: 'Bengaluru', budget: 1000, ...profile });

/** Asserts that a call fails with a given AppError code. */
export const failsWith = (code: string) => (error: unknown) => (error as { code?: string }).code === code;

export async function startServer() {
  const services = await freshServices();
  const server = createApp(services).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const call = async (
    method: string,
    path: string,
    options: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
  ) => {
    const response = await fetch(url + path, {
      method,
      headers: {
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        ...options.headers,
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const text = await response.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, headers: response.headers, json, text };
  };

  const token = async (profile: Record<string, unknown> = {}): Promise<string> =>
    (
      await call('POST', '/api/eval/token', {
        body: { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500, ...profile },
      })
    ).json.token;

  const mcp = async (bearer: string) => {
    const client = new Client({ name: 'contract-test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${bearer}` } },
      }),
    );
    const use = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args });
      const [block] = result.content as Array<{ text: string }>;
      const { text } = block!;
      // Our own errors are JSON. Schema errors from the SDK are plain text.
      const error = result.isError ? (text.startsWith('{') ? JSON.parse(text) : { code: 'INVALID_ARGUMENTS' }) : null;
      return { failed: Boolean(result.isError), data: result.structuredContent as any, error, text };
    };
    return { client, use, close: () => client.close() };
  };

  const close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await services.store.close();
  };
  return { services, url, call, token, mcp, close };
}
