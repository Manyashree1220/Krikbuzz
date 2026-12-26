import { Client } from 'pg';
import { logger } from '../../config/logger';

/**
 * Acquires and holds a PostgreSQL session-level advisory lock on a dedicated
 * pg.Client connection so only one simulator instance can own a given match
 * across processes and containers.
 */
export class AdvisoryLock {
  private client: Client | null = null;
  private held = false;

  constructor(
    private readonly connectionString: string,
    private readonly lockKey: string,
    private readonly onLost?: () => void,
  ) {}

  isHeld(): boolean {
    return this.held;
  }

  async tryAcquire(): Promise<boolean> {
    if (this.held) {
      return true;
    }

    const client = new Client({ connectionString: this.connectionString });

    try {
      await client.connect();

      const onDisconnect = (err?: Error): void => {
        if (this.client === client) {
          this.held = false;
          this.client = null;
          logger.warn(
            { lockKey: this.lockKey, err: err?.message },
            'Advisory lock connection lost; releasing ownership',
          );
          this.onLost?.();
        }
      };

      client.on('error', onDisconnect);
      client.on('end', () => onDisconnect());

      const result = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock(hashtext($1)) AS locked',
        [this.lockKey],
      );

      const locked = Boolean(result.rows[0]?.locked);
      if (!locked) {
        await client.end().catch(() => undefined);
        return false;
      }

      this.client = client;
      this.held = true;
      logger.info({ lockKey: this.lockKey }, 'Acquired PostgreSQL advisory lock');
      return true;
    } catch (error) {
      await client.end().catch(() => undefined);
      logger.warn(
        { lockKey: this.lockKey, err: error instanceof Error ? error.message : String(error) },
        'Failed attempt to acquire advisory lock',
      );
      return false;
    }
  }

  async release(): Promise<void> {
    const client = this.client;
    if (!client) {
      this.held = false;
      return;
    }

    this.client = null;
    this.held = false;

    try {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [this.lockKey]);
      logger.info({ lockKey: this.lockKey }, 'Released PostgreSQL advisory lock');
    } catch (error) {
      logger.warn(
        { lockKey: this.lockKey, err: error instanceof Error ? error.message : String(error) },
        'Error while releasing advisory lock',
      );
    } finally {
      await client.end().catch(() => undefined);
    }
  }
}
