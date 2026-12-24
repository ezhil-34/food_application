import type { Request, Response } from 'express';

const HEARTBEAT_MS = 25_000;

export interface EventStream {
  send: (event: string, data: unknown) => void;
  close: () => void;
}

export function openEventStream(req: Request, res: Response, onClose: () => void = () => {}): EventStream {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
  req.socket.setNoDelay(true);
  res.on('close', () => {
    clearInterval(heartbeat);
    onClose();
  });
  return {
    send: (event, data) => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    close: () => void res.end(),
  };
}
