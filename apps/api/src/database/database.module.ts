import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { createDatabase, type Database } from './database';

export const DATABASE = Symbol('DATABASE');

/**
 * Provides the Kysely instance (block B03). The pool connects lazily, so the
 * API starts without a database; readiness reports it as down.
 */
@Global()
@Module({
  providers: [
    {
      provide: DATABASE,
      useFactory: (): Database | null => (process.env.DATABASE_URL ? createDatabase(process.env.DATABASE_URL) : null),
    },
  ],
  exports: [DATABASE],
})
export class DatabaseModule implements OnModuleDestroy {
  constructor(@Inject(DATABASE) private readonly db: Database | null) {}

  async onModuleDestroy(): Promise<void> {
    await this.db?.destroy();
  }
}
