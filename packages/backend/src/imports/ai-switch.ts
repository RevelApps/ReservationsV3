import type { Database } from '../database/database.ts';

/**
 * The AI import kill switch (FEAT-025 part 7): a platform setting a Guestit
 * administrator turns off in the Admin console. Off = no AI call for any
 * import — the mapping is by hand and documents are not extracted — whatever
 * AI_PROVIDER says. Read before every analysis, so it takes effect at once.
 * A missing row counts as on (the environment's AI_IMPORT_ENABLED still applies).
 */
export async function importAiSwitchOn(db: Database): Promise<boolean> {
  const row = await db
    .selectFrom('platform_setting')
    .select('value_json')
    .where('key', '=', 'import.ai_enabled')
    .executeTakeFirst();
  return row ? row.value_json !== false : true;
}
