import { PrismaClient } from '@prisma/client';
import { logger } from '../../config/logger';
import { NotFoundError } from '../../shared/errors';
import { BallsRepository, toBallDTO, toBroadcastBallEvent } from '../balls/balls.repository';
import { BallDTO } from '../balls/balls.types';
import { applyDelivery, DEFAULT_MAX_LEGAL_BALLS_PER_INNINGS } from '../balls/scoring.service';
import { WebSocketHub } from '../websocket/ws.hub';
import { generateRealisticDelivery } from './simulator.generator';
import { AdvisoryLock } from './simulator.lock';

export interface SimulatorConfig {
  matchId: string;
  intervalMs: number;
  lockRetryMs: number;
  databaseUrl: string;
  maxLegalBallsPerInnings?: number;
}

/**
 * Always-live cricket simulator for the demo match.
 * - Single-owner guaranteed via PostgreSQL session-level advisory lock.
 * - Recovers state and monotonic sequence from PostgreSQL on start/restart.
 * - Persists every ball inside a transaction BEFORE broadcasting to WebSockets.
 * - Handles over lifecycle transitions, commentary job creation, and innings progression.
 */
export class MatchSimulatorService {
  private readonly lock: AdvisoryLock;
  private readonly ballsRepository: BallsRepository;
  private readonly maxLegalBalls: number;

  private tickTimer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private running = false;
  private inFlight: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly wsHub: WebSocketHub | null,
    private readonly config: SimulatorConfig,
  ) {
    this.ballsRepository = new BallsRepository(prisma);
    this.maxLegalBalls = config.maxLegalBallsPerInnings ?? DEFAULT_MAX_LEGAL_BALLS_PER_INNINGS;
    this.lock = new AdvisoryLock(
      config.databaseUrl,
      `krikbuzz_simulator_${config.matchId}`,
      () => this.handleLockLost(),
    );
  }

  isActive(): boolean {
    return this.running && this.lock.isHeld();
  }

  async start(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    await this.attemptAcquireAndRun();
  }

  private async attemptAcquireAndRun(): Promise<void> {
    if (!this.running) {
      return;
    }

    const acquired = await this.lock.tryAcquire();
    if (!acquired) {
      logger.info(
        { matchId: this.config.matchId, retryMs: this.config.lockRetryMs },
        'Another instance owns the simulator lock; standing by',
      );
      this.scheduleRetry();
      return;
    }

    logger.info(
      { matchId: this.config.matchId, intervalMs: this.config.intervalMs },
      'Starting always-live demo match simulator',
    );
    this.startLoop();
  }

  private scheduleRetry(): void {
    if (!this.running || this.retryTimer) {
      return;
    }
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.attemptAcquireAndRun();
    }, this.config.lockRetryMs);
    this.retryTimer.unref();
  }

  private handleLockLost(): void {
    this.clearTickTimer();
    if (this.running) {
      this.scheduleRetry();
    }
  }

  private clearTickTimer(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private startLoop(): void {
    this.clearTickTimer();

    void this.runTick();

    this.tickTimer = setInterval(() => {
      void this.runTick();
    }, this.config.intervalMs);
    this.tickTimer.unref();
  }

  private async runTick(): Promise<void> {
    if (!this.running || !this.lock.isHeld() || this.inFlight) {
      return;
    }

    const task = this.simulateSingleBall(this.config.matchId).then(() => undefined).catch((error) => {
      logger.error(
        {
          matchId: this.config.matchId,
          err: error instanceof Error ? error.message : String(error),
        },
        'Simulator failed to generate/persist delivery',
      );
    });

    this.inFlight = task;
    try {
      await task;
    } finally {
      this.inFlight = null;
    }
  }

  /**
   * Simulates a single delivery for the target match using the canonical scoring
   * engine and transactional repository. Commits BEFORE broadcasting to WebSockets.
   */
  async simulateSingleBall(targetMatchId: string = this.config.matchId): Promise<BallDTO> {
    const match = await this.prisma.match.findUnique({
      where: { id: targetMatchId },
      select: {
        id: true,
        currentCycle: true,
        currentInnings: true,
        totalRuns: true,
        totalWickets: true,
        legalBalls: true,
      },
    });

    if (!match) {
      throw new NotFoundError(`Match '${targetMatchId}' not found`);
    }

    let activeCycle = match.currentCycle;
    let state = {
      innings: match.currentInnings,
      totalRuns: match.totalRuns,
      totalWickets: match.totalWickets,
      legalBalls: match.legalBalls,
    };

    if (state.totalWickets >= 10 || state.legalBalls >= this.maxLegalBalls) {
      const advancingFromInnings2 = state.innings >= 2;
      if (advancingFromInnings2) {
        activeCycle += 1;
      }
      state = {
        innings: advancingFromInnings2 ? 1 : 2,
        totalRuns: 0,
        totalWickets: 0,
        legalBalls: 0,
      };
    }

    const delivery = generateRealisticDelivery(state);
    const computed = applyDelivery(state, delivery, this.maxLegalBalls);

    const completingInnings2 = computed.inningsComplete && state.innings >= 2;
    const nextMatchState = computed.inningsComplete
      ? {
          currentCycle: completingInnings2 ? activeCycle + 1 : activeCycle,
          currentInnings: completingInnings2 ? 1 : 2,
          totalRuns: 0,
          totalWickets: 0,
          legalBalls: 0,
        }
      : {
          currentCycle: activeCycle,
          currentInnings: computed.nextState.innings,
          totalRuns: computed.nextState.totalRuns,
          totalWickets: computed.nextState.totalWickets,
          legalBalls: computed.nextState.legalBalls,
        };

    // Persist FIRST (ball tagged with activeCycle + over lifecycle + commentary job + prediction scoring)
    const committedBall = await this.ballsRepository.commitBallAndUpdateMatch(
      targetMatchId,
      computed,
      nextMatchState,
      activeCycle,
    );

    if (this.wsHub) {
      this.wsHub.broadcast(toBroadcastBallEvent(committedBall));
    }

    logger.debug(
      {
        matchId: committedBall.matchId,
        seq: committedBall.seq,
        innings: committedBall.innings,
        over: `${committedBall.overNumber}.${committedBall.ballInOver}`,
        totalRuns: committedBall.totalRuns,
        wicket: committedBall.wicket,
        legal: committedBall.legal,
        inningsComplete: computed.inningsComplete,
      },
      'Simulated and broadcast cricket delivery',
    );

    return toBallDTO(committedBall);
  }

  /**
   * Executes a bounded number of controlled simulation ticks (for ADMIN endpoint).
   * Never spawns another background simulator loop.
   */
  async simulateControlledTicks(targetMatchId: string, count = 1): Promise<BallDTO[]> {
    const balls: BallDTO[] = [];
    for (let i = 0; i < count; i += 1) {
      const ball = await this.simulateSingleBall(targetMatchId);
      balls.push(ball);
    }
    return balls;
  }

  async stop(): Promise<void> {
    this.running = false;
    this.clearTickTimer();

    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    if (this.inFlight) {
      await this.inFlight;
    }

    await this.lock.release();
    logger.info({ matchId: this.config.matchId }, 'Simulator stopped cleanly');
  }
}
