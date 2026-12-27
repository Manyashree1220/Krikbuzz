import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { parseNonNegativeInt } from '../../shared/types';
import { WebSocketHub } from './ws.hub';
import { WsErrorMessage } from './ws.types';

export interface AttachedWebSocketServer {
  wss: WebSocketServer;
  close: () => Promise<void>;
}

function sendRawErrorAndClose(
  ws: WebSocket,
  closeCode: number,
  errorCode: string,
  message: string,
): void {
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }
  const payload: WsErrorMessage = { type: 'error', code: errorCode, message };
  const reason = message.slice(0, 120);
  const closeNow = (): void => {
    try {
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(closeCode, reason);
      }
    } catch {
      ws.terminate();
    }
    const forceCloseTimer = setTimeout(() => {
      if (ws.readyState !== WebSocket.CLOSED) {
        ws.terminate();
      }
    }, 1500);
    forceCloseTimer.unref();
  };
  try {
    ws.send(JSON.stringify(payload), () => {
      closeNow();
    });
  } catch {
    closeNow();
  }
}

export function attachWebSocketServer(
  server: http.Server,
  hub: WebSocketHub,
): AttachedWebSocketServer {
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: env.WS_MAX_PAYLOAD_BYTES,
  });

  hub.startHeartbeat();

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    const rawUrl = req.url ?? '';
    let url: URL;
    try {
      url = new URL(rawUrl, 'http://localhost');
    } catch {
      sendRawErrorAndClose(ws, 4000, 'INVALID_URL', 'Malformed WebSocket URL');
      return;
    }

    const matchId = url.searchParams.get('matchId')?.trim() ?? '';
    if (!matchId) {
      sendRawErrorAndClose(ws, 4000, 'MISSING_MATCH_ID', 'Query parameter "matchId" is required');
      return;
    }

    const rawSince = url.searchParams.get('since') ?? '0';
    const since = parseNonNegativeInt(rawSince);
    if (since === null) {
      sendRawErrorAndClose(
        ws,
        4001,
        'INVALID_SINCE',
        'Query parameter "since" must be a non-negative integer',
      );
      return;
    }

    // Handle asynchronously while capturing any unexpected failure
    void hub.handleConnection(ws, matchId, since).catch((error) => {
      logger.error(
        { matchId, since, err: error instanceof Error ? error.message : String(error) },
        'Unhandled error in WebSocket connection handler',
      );
      sendRawErrorAndClose(ws, 1011, 'INTERNAL_ERROR', 'Internal server error');
    });
  });

  wss.on('error', (error) => {
    logger.error({ err: error.message }, 'WebSocketServer error');
  });

  const close = async (): Promise<void> => {
    hub.closeAll();
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
  };

  return { wss, close };
}
