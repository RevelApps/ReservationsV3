import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';

/** Checks that PostgreSQL answers, through the shared Kysely instance (block B03). */
export abstract class DatabaseProbe {
  abstract isReachable(): Promise<boolean>;
}

@Injectable()
export class KyselyDatabaseProbe extends DatabaseProbe {
  private readonly logger = new Logger(KyselyDatabaseProbe.name);

  constructor(@Inject(DATABASE) private readonly db: Database | null) {
    super();
  }

  async isReachable(): Promise<boolean> {
    if (!this.db) {
      this.logger.warn('DATABASE_URL is not set; readiness reports the database as down');
      return false;
    }
    try {
      await sql`SELECT 1`.execute(this.db);
      return true;
    } catch (error) {
      // The error name only: a connection error may carry the connection string.
      this.logger.warn(`database not reachable: ${(error as Error).name}`);
      return false;
    }
  }
}
