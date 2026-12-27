import crypto from 'crypto';
import WebSocket from 'ws';
import { logger } from '../../config/logger';
import { CommentaryEvent } from '../ai/ai.types';
import { BallsRepository, toBroadcastBallEvent } from '../balls/balls.repository';
import { BroadcastBallEvent } from '../balls/balls.types';
import { BroadcastChatEvent } from '../chat/chat.types';
import { WsClientState, WsErrorMessage, WsHubConfig, WsOutboundPayload } from './ws.types';

export class WebSocketHub {
  private readonly rooms = new Map<string, Set<WsClientState>>();
  private readonly allClients = new Set<WsClientState>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly ballsRepository: BallsRepository,
    private readonly config: WsHubConfig,
  ) {}

  startHeartbeat(): void {
    if (this.heartbeatTimer) {
      return;
    }
    this.heartbeatTimer = setInterval(() => {
      for (const client of this.allClients) {
        if (!client.isAlive) {
          logger.debug({ clientId: client.id, matchId: client.matchId }, 'Terminating stale WebSocket client');
          this.removeClient(client);
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }, this.config.heartbeatIntervalMs);
    this.heartbeatTimer.unref();
  }

  stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  getConnectionCount(matchId?: string): number {
    if (matchId) {
      return this.rooms.get(matchId)?.size ?? 0;
    }
    return this.allClients.size;
  }

  private sendJson(client: WsClientState, payload: WsOutboundPayload): boolean {
    if (client.closed || client.ws.readyState !== WebSocket.OPEN) {
      return false;
    }

    // Backpressure protection: disconnect slow consumers rather than exhausting memory
    if (client.ws.bufferedAmount > this.config.maxBufferedAmountBytes) {
      logger.warn(
        {
          clientId: client.id,
          matchId: client.matchId,
          bufferedAmount: client.ws.bufferedAmount,
        },
        'Closing slow WebSocket client due to backpressure',
      );
      this.removeClient(client);
      client.ws.close(1013, 'Slow consumer backpressure limit exceeded');
      return false;
    }

    try {
      client.ws.send(JSON.stringify(payload));
      return true;
    } catch (error) {
      logger.warn(
        { clientId: client.id, err: error instanceof Error ? error.message : String(error) },
        'Failed to send WebSocket message',
      );
      this.removeClient(client);
      client.ws.terminate();
      return false;
    }
  }

  private sendErrorAndClose(ws: WebSocket, code: number, errorCode: string, message: string): void {
    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }
    const errorMsg: WsErrorMessage = { type: 'error', code: errorCode, message };
    const reason = message.slice(0, 120);
    const closeNow = (): void => {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(code, reason);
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
      ws.send(JSON.stringify(errorMsg), () => {
        closeNow();
      });
    } catch {
      closeNow();
    }
  }

  private registerClient(client: WsClientState): void {
    this.allClients.add(client);
    let room = this.rooms.get(client.matchId);
    if (!room) {
      room = new Set<WsClientState>();
      this.rooms.set(client.matchId, room);
    }
    room.add(client);
  }

  private removeClient(client: WsClientState): void {
    if (client.closed) {
      return;
    }
    client.closed = true;
    client.replayBuffer.length = 0;
    this.allClients.delete(client);

    const room = this.rooms.get(client.matchId);
    if (room) {
      room.delete(client);
      if (room.size === 0) {
        this.rooms.delete(client.matchId);
      }
    }
  }

  /**
   * Race-safe replay-to-live transition for ball events.
   */
  async handleConnection(ws: WebSocket, matchId: string, since: number): Promise<void> {
    const exists = await this.ballsRepository.matchExists(matchId);
    if (!exists) {
      this.sendErrorAndClose(ws, 4004, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
      return;
    }

    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }

    const client: WsClientState = {
      id: crypto.randomUUID(),
      ws,
      matchId,
      mode: 'REPLAY',
      lastSentSeq: since,
      replayBuffer: [],
      isAlive: true,
      closed: false,
    };

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      this.removeClient(client);
      logger.debug({ clientId: client.id, matchId }, 'WebSocket client disconnected');
    });

    ws.on('error', (error) => {
      logger.debug(
        { clientId: client.id, matchId, err: error.message },
        'WebSocket client error',
      );
      this.removeClient(client);
    });

    // Register in REPLAY mode before querying DB so no concurrent ball broadcasts are missed
    this.registerClient(client);

    try {
      const highWaterMark = await this.ballsRepository.getHighWaterMark(matchId);

      if (client.closed) {
        return;
      }

      if (highWaterMark > since) {
        const persisted = await this.ballsRepository.findBallsSince(matchId, since, highWaterMark);
        if (client.closed) {
          return;
        }

        for (const ball of persisted) {
          if (client.closed) {
            return;
          }
          if (ball.seq <= client.lastSentSeq) {
            continue;
          }
          const ok = this.sendJson(client, toBroadcastBallEvent(ball));
          if (!ok) {
            return;
          }
          client.lastSentSeq = ball.seq;
        }
      }

      while (client.replayBuffer.length > 0 && !client.closed) {
        const pending = client.replayBuffer;
        client.replayBuffer = [];
        pending.sort((a, b) => a.seq - b.seq);

        for (const event of pending) {
          if (client.closed) {
            return;
          }
          if (event.seq <= client.lastSentSeq) {
            continue;
          }

          if (event.seq > client.lastSentSeq + 1) {
            const gapBalls = await this.ballsRepository.findBallsSince(
              matchId,
              client.lastSentSeq,
              event.seq - 1,
            );
            for (const gapBall of gapBalls) {
              if (client.closed) {
                return;
              }
              if (gapBall.seq <= client.lastSentSeq) {
                continue;
              }
              if (!this.sendJson(client, toBroadcastBallEvent(gapBall))) {
                return;
              }
              client.lastSentSeq = gapBall.seq;
            }
          }

          if (event.seq <= client.lastSentSeq) {
            continue;
          }
          if (!this.sendJson(client, event)) {
            return;
          }
          client.lastSentSeq = event.seq;
        }
      }

      if (!client.closed) {
        client.mode = 'LIVE';
        logger.debug(
          { clientId: client.id, matchId, lastSentSeq: client.lastSentSeq },
          'WebSocket client transitioned to LIVE mode',
        );
      }
    } catch (error) {
      logger.error(
        {
          clientId: client.id,
          matchId,
          err: error instanceof Error ? error.message : String(error),
        },
        'Failed during WebSocket replay-to-live transition',
      );
      if (!client.closed) {
        this.sendErrorAndClose(ws, 1011, 'REPLAY_FAILED', 'Failed to replay match events');
        this.removeClient(client);
      }
    }
  }

  /**
   * Broadcasts a committed ball event (participates in replay buffer & seq monotonicity).
   */
  broadcast(event: BroadcastBallEvent): void {
    const room = this.rooms.get(event.matchId);
    if (!room || room.size === 0) {
      return;
    }

    const clients = Array.from(room);
    for (const client of clients) {
      if (client.closed) {
        continue;
      }

      if (client.mode === 'REPLAY') {
        if (client.replayBuffer.length >= this.config.maxReplayBuffer) {
          logger.warn(
            { clientId: client.id, matchId: client.matchId },
            'Closing WebSocket client: replay buffer overflow',
          );
          this.removeClient(client);
          client.ws.close(1013, 'Replay buffer exceeded; reconnect with latest seq');
          continue;
        }
        client.replayBuffer.push(event);
        continue;
      }

      if (event.seq <= client.lastSentSeq) {
        continue;
      }

      if (this.sendJson(client, event)) {
        client.lastSentSeq = event.seq;
      }
    }
  }

  /**
   * Broadcasts a committed chat message strictly to clients subscribed to that match.
   * Never alters ball replay sequence tracking.
   */
  broadcastChat(event: BroadcastChatEvent): void {
    const room = this.rooms.get(event.matchId);
    if (!room || room.size === 0) {
      return;
    }

    const outbound = {
      type: 'chat' as const,
      message: event.message,
    };

    const clients = Array.from(room);
    for (const client of clients) {
      if (client.closed) {
        continue;
      }
      this.sendJson(client, outbound as BroadcastChatEvent);
    }
  }

  /**
   * Broadcasts an asynchronous AI commentary event for a ball strictly to clients
   * subscribed to that match. Never blocks or alters ball event sequencing.
   */
  broadcastCommentary(event: CommentaryEvent): void {
    const room = this.rooms.get(event.matchId);
    if (!room || room.size === 0) {
      return;
    }

    const clients = Array.from(room);
    for (const client of clients) {
      if (client.closed) {
        continue;
      }
      this.sendJson(client, event);
    }
  }

  closeAll(): void {
    this.stopHeartbeat();
    const clients = Array.from(this.allClients);
    for (const client of clients) {
      this.removeClient(client);
      if (client.ws.readyState === WebSocket.OPEN || client.ws.readyState === WebSocket.CONNECTING) {
        client.ws.close(1001, 'Server shutting down');
      }
    }
  }
}
