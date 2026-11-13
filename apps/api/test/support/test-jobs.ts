import { createBoss, ensureQueues, JobQueue } from '@guestit/backend';

/**
 * A job producer for tests that wire services without Nest (block B07): the
 * same pg-boss settings as the api (enqueue only, schema untouched).
 */
export async function startTestJobs(url: string): Promise<{ jobs: JobQueue; stop: () => Promise<void> }> {
  const boss = createBoss({ connectionString: url, role: 'producer', max: 2 });
  boss.on('error', () => undefined);
  await boss.start();
  await ensureQueues(boss);
  return { jobs: new JobQueue(boss), stop: () => boss.stop({ graceful: false, timeout: 5_000 }) };
}
