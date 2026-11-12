import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';

/** Checks that PostgreSQL answers. Kysely and the transaction helper follow in block B03. */
export abstract class DatabaseProbe {
  abstract isReachable(): Promise<boolean>;
}

@Injectable()
export class PgDatabaseProbe extends DatabaseProbe implements OnModuleDestroy {
  private readonly logger = new Logger(PgDatabaseProbe.name);
  private pool: Pool | undefined;

  constructor(private readonly connectionString: string | undefined) {
    super();
  }

  async isReachable(): Promise<boolean> {
    if (!this.connectionString) {
      this.logger.warn('DATABASE_URL is not set; readiness reports the database as down');
      return false;
    }
    this.pool ??= new Pool({
      connectionString: this.connectionString,
      max: 1,
      connectionTimeoutMillis: 2000,
      idleTimeoutMillis: 10_000,
    });
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch (error) {
      // The message only: a connection error may carry the connection string.
      this.logger.warn(`database not reachable: ${(error as Error).name}`);
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }
}
