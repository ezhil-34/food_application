import { Router } from 'express';
import { z } from 'zod';
import type { Genie } from '../../agent/genie.js';
import { currentUser } from '../auth.js';
import { chatLimiter } from '../limits.js';
import * as schemas from '../schemas.js';
import { openEventStream } from '../sse.js';
import { AppError } from '../../lib/errors.js';

export function chatRoutes(genie: Genie): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    res.json({ messages: await genie.history(currentUser(req)) });
  });

  router.delete('/', async (req, res) => {
    await genie.reset(currentUser(req));
    res.status(204).end();
  });

  router.post('/', chatLimiter, async (req, res) => {
    const { message, llm } = z
      .object({ message: schemas.messageText, llm: schemas.llmConfig.optional() })
      .parse(req.body);
    const user = currentUser(req);
    if (!req.accepts(['json', 'text/event-stream']) || !req.get('accept')?.includes('text/event-stream')) {
      res.json(await genie.chat(user, message, undefined, llm));
      return;
    }

    const stream = openEventStream(req, res);
    try {
      const result = await genie.chat(user, message, stream.send, llm);
      stream.send('done', result);
    } catch (error) {
      if (!(error instanceof AppError)) console.error('Chat turn failed:', error);
      stream.send('error', {
        error: error instanceof AppError ? error.message : 'Genie hit a problem. Check your cart and try again.',
      });
    } finally {
      stream.close();
    }
  });
  return router;
}
