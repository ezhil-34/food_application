import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Router } from 'express';
import { bearerToken } from '../http/auth.js';
import { mcpLimiter } from '../http/limits.js';
import type { Services } from '../services/index.js';
import { createMcpServer } from './server.js';

const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null });

/** Streamable HTTP, stateless: each request authenticates and gets its own server instance. */
export function mcpRouter(services: Services): Router {
  const router = Router();

  router.post('/', mcpLimiter, async (req, res) => {
    const token = bearerToken(req);
    const user = token ? await services.accounts.authenticate(token, 'mcp') : null;
    if (!user) {
      res
        .status(401)
        .set('WWW-Authenticate', `Bearer realm="twiggy"${token ? ', error="invalid_token"' : ''}`)
        .json(rpcError(-32001, 'Send a valid token in the Authorization: Bearer header.'));
      return;
    }

    const server = createMcpServer(services, user);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => void Promise.allSettled([transport.close(), server.close()]));
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  router.all('/', (_req, res) => {
    res.status(405).set('Allow', 'POST').json(rpcError(-32000, 'This server is stateless. Use POST.'));
  });

  return router;
}
