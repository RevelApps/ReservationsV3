import { parseArgs } from 'node:util';
import { createDatabase } from '../database/database';
import { grantPlatformAdmin, PlatformAdminError, revokePlatformAdmin } from './platform-admin';

/**
 * npm run admin:grant -- --email <address> --operator <your name> --reason "<why>"
 * npm run admin:revoke -- --email <address> --operator <your name> --reason "<why>"
 * Uses DATABASE_MIGRATION_URL (block B26; register DR-110). Prints the outcome
 * and the account id — never the address.
 */
async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: { email: { type: 'string' }, operator: { type: 'string' }, reason: { type: 'string' } },
  });
  if ((command !== 'grant' && command !== 'revoke') || !values.email) {
    process.stderr.write('usage: admin <grant|revoke> --email <address> --operator <name> --reason "<why>"\n');
    return 2;
  }
  const url = process.env.DATABASE_MIGRATION_URL;
  if (!url) {
    process.stderr.write(
      'DATABASE_MIGRATION_URL is not set (the application role cannot change Guestit Admin rights).\n',
    );
    return 2;
  }
  const db = createDatabase(url, { maxConnections: 1 });
  try {
    const input = {
      email: values.email,
      operator: values.operator ?? '',
      reason: values.reason ?? '',
      now: new Date(),
    };
    const outcome = command === 'grant' ? await grantPlatformAdmin(db, input) : await revokePlatformAdmin(db, input);
    process.stdout.write(`${outcome.result} (account ${outcome.userId})\n`);
    return 0;
  } catch (error) {
    if (error instanceof PlatformAdminError) {
      process.stderr.write(`${error.code}: ${error.message}\n`);
      return 1;
    }
    throw error;
  } finally {
    await db.destroy();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`failed: ${(error as Error).name}\n`);
    process.exit(1);
  },
);
