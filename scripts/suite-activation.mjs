// Which CI suites are required at the current stage of the build plan.
// Pure functions; run-suite.mjs reads the files, the tests in
// scripts/tests/suite-activation.test.mjs exercise the rules directly.
//
// Rules (docs/testing/TEST-STRATEGY.md § Suite activation):
// - A suite is REQUIRED once the block named in scripts/test-suite-activation.json
//   has status In progress, In review or Merged in DEVELOPMENT-STATUS.md.
// - A suite with test files always runs and must pass, whatever its activation.
// - Only an EMPTY suite whose block has not started is NOT APPLICABLE.
// - Anything that cannot be read or parsed fails closed: the suite is required.

export const ACTIVE_STATUSES = new Set(['In progress', 'In review', 'Merged']);
export const INACTIVE_STATUSES = new Set(['Not started', 'Blocked']);

/** Block statuses from DEVELOPMENT-STATUS.md (the "Blocks" table rows). */
export function parseBlockStatuses(statusText) {
  const statuses = new Map();
  for (const match of statusText.matchAll(/^\| (B\d{2}) \| [^|]+ \| ([^|]+) \|/gm)) {
    statuses.set(match[1], match[2].trim());
  }
  return statuses;
}

/**
 * For each suite: { required, reason }. `activation` is the parsed
 * test-suite-activation.json; `statuses` comes from parseBlockStatuses, or is
 * null when the status file could not be read (then everything is required).
 */
export function suiteRequirements(suites, activation, statuses) {
  const result = new Map();
  for (const suite of suites) {
    const block = activation?.suites?.[suite]?.activatedBy;
    if (!block) {
      result.set(suite, { required: true, reason: 'no activation entry — required (fail closed)' });
      continue;
    }
    if (!statuses) {
      result.set(suite, { required: true, reason: 'status file unreadable — required (fail closed)' });
      continue;
    }
    const status = statuses.get(block);
    if (ACTIVE_STATUSES.has(status)) {
      result.set(suite, { required: true, reason: `activated by ${block} (${status})` });
    } else if (INACTIVE_STATUSES.has(status)) {
      result.set(suite, { required: false, reason: `activated by ${block}, which is ${status}` });
    } else {
      result.set(suite, {
        required: true,
        reason: `activated by ${block}, status ${status ? `"${status}" unknown` : 'missing'} — required (fail closed)`,
      });
    }
  }
  return result;
}

/**
 * Outcome of one suite: 'passed', 'failed', 'empty' (required but no test
 * files — a failure) or 'n/a' (no test files and not yet required).
 * `ran` is undefined when the suite had no files, else true/false for success.
 */
export function classify({ required, fileCount, ran }) {
  if (fileCount > 0) return ran ? 'passed' : 'failed';
  return required ? 'empty' : 'n/a';
}

/** The run is green when no suite failed and no required suite was empty. */
export function isGreen(outcomes) {
  return outcomes.every((o) => o === 'passed' || o === 'n/a');
}
