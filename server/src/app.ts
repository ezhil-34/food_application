import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { Genie } from './agent/genie.js';
import { config, isProduction, ROOT_DIR } from './config.js';
import { authenticate, requireSameOrigin } from './http/auth.js';
import { errorHandler } from './http/errors.js';
import { apiLimiter } from './http/limits.js';
import { authRoutes, evalRoutes } from './http/routes/account.js';
import { adminRoutes } from './http/routes/admin.js';
import { chatRoutes } from './http/routes/chat.js';
import { commerceRoutes } from './http/routes/commerce.js';
import { metaRoutes } from './http/routes/meta.js';
import { deliveryRoutes, groupRoutes, kitchenChatRoutes, partnerRoutes } from './http/routes/social.js';
import { mcpRouter } from './mcp/http.js';
import type { Services } from './services/index.js';

const WEB_DIST = path.join(ROOT_DIR, 'web', 'dist');

export function createApp(services: Services): Express {
  const app = express();
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: isProduction ? [] : null,
        },
      },
      strictTransportSecurity: isProduction,
    }),
  );
  app.use(express.json({ limit: '64kb' }));

  // Any origin may reach /mcp because it only accepts bearer tokens, which browsers never attach on their own.
  app.use('/mcp', cors({ origin: '*', exposedHeaders: ['WWW-Authenticate'] }), mcpRouter(services));

  const api = express.Router();
  api.use(apiLimiter, cors({ origin: config.CORS_ORIGINS }), requireSameOrigin);
  api.use(metaRoutes(services));
  api.use('/eval', evalRoutes(services));
  api.use('/auth', authRoutes(services));
  api.use('/groups', groupRoutes(services));
  api.use('/deliveries', deliveryRoutes(services));
  api.use('/admin', adminRoutes(services));
  api.use(authenticate(services));
  api.use('/chat', chatRoutes(new Genie(services)));
  api.use('/kitchen', kitchenChatRoutes(services));
  api.use('/partner', partnerRoutes(services));
  api.use(commerceRoutes(services));
  api.use((_req, res) => {
    res.status(404).json({ error: 'No such endpoint.', code: 'NOT_FOUND' });
  });
  app.use('/api', api);

  if (fs.existsSync(WEB_DIST)) {
    app.use(express.static(WEB_DIST, { index: false, maxAge: isProduction ? '1h' : 0 }));
    app.get('/{*path}', (_req, res) => res.sendFile(path.join(WEB_DIST, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
