#!/usr/bin/env node
// Local CI (register DR-38): runs the jobs of .github/workflows/pr-checks.yml
// and block-tests.yml on this machine while GitHub Actions is paused
// (repository variable CI_ENABLED unset).
//
//   PR_TITLE="[B05] Staff identity: ..." npm run ci:local
//
// Needs: a clean working tree (CI tests the committed code), origin/main
// fetched, PostgreSQL through TEST_DATABASE_ADMIN_URL or Docker. Optional:
// Docker (image build and smoke test), gitleaks (secret scan) — without them
// those jobs are reported NOT RUN, never PASS.
//
// Exit code: 0 every job passed · 1 a job failed · 2 nothing failed, but at
// least one job did not run. The summary table goes into the PR description.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PYTHON = process.env.PYTHON ?? 'python3';

function sh(command, env = {}) {
  console.log(`\n$ ${command}`);
  const result = spawnSync(command, { cwd: ROOT, shell: '/bin/sh', stdio: 'inherit', env: { ...process.env, ...env } });
  return result.status === 0;
}

function capture(command, env = {}) {
  const result = spawnSync(command, { cwd: ROOT, shell: '/bin/sh', encoding: 'utf8', env: { ...process.env, ...env } });
  return { ok: result.status === 0, out: (result.stdout ?? '').trim() };
}

const has = (tool) => capture(`command -v ${tool}`).ok && (tool !== 'docker' || capture('docker info').ok);

const results = [];
function job(name, run) {
  console.log(`\n=== ${name}`);
  let outcome;
  try {
    outcome = run();
  } catch (error) {
    console.error(error);
    outcome = 'FAIL';
  }
  const [status, note = ''] = Array.isArray(outcome)
    ? outcome
    : [outcome === true ? 'PASS' : outcome === false ? 'FAIL' : outcome];
  results.push({ job: name, status, note });
}

// --- preconditions --------------------------------------------------------
const dirty = capture('git status --porcelain').out;
const branch = capture('git rev-parse --abbrev-ref HEAD').out;
const head = capture('git rev-parse HEAD').out;
const base = capture('git merge-base origin/main HEAD').out;
if (dirty) {
  console.error('The working tree is not clean. CI tests committed code: commit first, then run ci:local.\n' + dirty);
  process.exit(1);
}
const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const docker = has('docker');

// --- the jobs (same order and commands as CI) -----------------------------
job('docs-validate', () => sh(`${PYTHON} scripts/validate_docs.py --junit`));

job('pr-hygiene', () => {
  if (!process.env.PR_TITLE) return ['FAIL', 'set PR_TITLE to the pull request title'];
  return (
    sh(`${PYTHON} -m unittest discover -s scripts/tests`) &&
    sh(`${PYTHON} scripts/check_pr.py`, { HEAD_REF: branch, BASE_REF: 'main', BASE_SHA: base, HEAD_SHA: head })
  );
});

job('build-lint-unit', () => sh('npm ci') && sh('npm run verify') && sh('npm run build'));

job('contract-diff', () => {
  if (!sh('npm run contracts:build')) return false;
  const changed = capture('git status --porcelain -- packages/contracts/openapi').out;
  if (changed) {
    sh('git --no-pager diff -- packages/contracts/openapi');
    sh('git checkout -- packages/contracts/openapi');
    return ['FAIL', 'packages/contracts/openapi is out of date: run npm run contracts:build and commit'];
  }
  return true;
});

job('migrations', () => {
  if (!adminUrl) return ['NOT RUN', 'set TEST_DATABASE_ADMIN_URL'];
  const name = `guestit_ci_${randomBytes(4).toString('hex')}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const env = { DATABASE_MIGRATION_URL: url.toString(), DATABASE_URL: url.toString() };
  const psql = (sql) => sh(`psql "${adminUrl}" -qc "${sql}"`);
  if (!psql(`CREATE DATABASE ${name}`)) return false;
  try {
    const count = Number(capture('ls db/migrations/*.sql | wc -l').out);
    let ok = sh('npm run db:check') && sh('npm run db:up', env);
    for (let step = 0; ok && step < count; step++) ok = sh('npm run db:down', env);
    ok = ok && capture('npm run db:status', env).out.includes('Applied: 0');
    ok = ok && sh('npm run db:up', env) && sh('npm run db:types', env);
    if (ok && !sh('git --no-pager diff --exit-code -- packages/backend/src/database/db.generated.ts')) {
      sh('git checkout -- packages/backend/src/database/db.generated.ts');
      return ['FAIL', 'generated Kysely types differ from the migrated schema'];
    }
    return ok ? ['PASS', `${count} migrations up, all down, up`] : false;
  } finally {
    psql(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  }
});

job('security-scan', () => {
  if (!sh('npm audit --audit-level=high')) return false;
  if (!has('gitleaks')) return ['NOT RUN', 'npm audit passed; gitleaks is not installed, secret scan not run'];
  return sh(`gitleaks git --log-opts="${base}..${head}" --redact --no-banner --exit-code 1 .`);
});

job('block-tests (test:all)', () => {
  if (!adminUrl && !docker) return ['NOT RUN', 'needs TEST_DATABASE_ADMIN_URL or Docker'];
  return [
    sh('npm run test:all') ? 'PASS' : 'FAIL',
    adminUrl ? 'databases via TEST_DATABASE_ADMIN_URL' : 'Testcontainers',
  ];
});

job('images / build-and-smoke', () => {
  if (!docker) return ['NOT RUN', 'Docker is not available'];
  const sha = head;
  for (const target of ['api', 'worker', 'web']) {
    if (!sh(`docker build --target ${target} --build-arg COMMIT_SHA=${sha} -t guestit-${target}:${sha} .`))
      return false;
  }
  const name = `guestit-ci-${randomBytes(3).toString('hex')}`;
  try {
    if (!sh(`docker run -d --name ${name}-api -p 3999:3000 guestit-api:${sha}`)) return false;
    let health = '';
    for (let i = 0; i < 30 && !health; i++) {
      health = capture('curl -fs http://localhost:3999/health').out;
      if (!health) spawnSync('sleep', ['1']);
    }
    if (!health.includes(`"commitSha":"${sha}"`)) return ['FAIL', 'api /health did not report the commit SHA'];
    if (!sh(`docker run -d --name ${name}-worker guestit-worker:${sha}`)) return false;
    spawnSync('sleep', ['5']);
    if (capture(`docker inspect -f '{{.State.Running}}' ${name}-worker`).out !== 'true')
      return ['FAIL', 'worker exited'];
    return true;
  } finally {
    capture(`docker rm -f ${name}-api ${name}-worker`);
  }
});

// --- summary --------------------------------------------------------------
const failed = results.some((r) => r.status === 'FAIL');
const notRun = results.some((r) => r.status === 'NOT RUN');
const verdict = failed ? 'FAILED' : notRun ? 'INCOMPLETE' : 'PASSED';
const table = [
  `Local CI (npm run ci:local) — ${verdict} — commit ${head.slice(0, 7)} on ${branch}`,
  '',
  '| Job | Result | Note |',
  '|---|---|---|',
  ...results.map((r) => `| ${r.job} | ${r.status} | ${r.note} |`),
].join('\n');
console.log(`\n${table}\n`);
mkdirSync(join(ROOT, 'build'), { recursive: true });
writeFileSync(
  join(ROOT, 'build', 'ci-local-report.json'),
  JSON.stringify({ verdict, commit: head, branch, results }, null, 2) + '\n',
);
process.exit(failed ? 1 : notRun ? 2 : 0);
