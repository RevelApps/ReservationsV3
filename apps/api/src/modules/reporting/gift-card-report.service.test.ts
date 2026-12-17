import { describe, expect, it } from 'vitest';
import { ApiError } from '../../common/api-error';
import { type AccessDecision, type Permission, PermissionChecker, type ScopeTarget } from '../tenancy/access';
import { GiftCardReportService } from './gift-card-report.service';

/**
 * FEAT-025 item 12 (register DR-171 g): the route needs report.read; the
 * service also needs giftcard.read in the same scope, before it reads
 * anything. Without a database the granted case reaches the query (and fails
 * there), which shows the check comes first.
 */
class Fixed extends PermissionChecker {
  readonly asked: { permission: Permission; target: ScopeTarget }[] = [];
  constructor(private readonly answer: AccessDecision) {
    super();
  }
  decide(_userId: string, permission: Permission, target: ScopeTarget): Promise<AccessDecision> {
    this.asked.push({ permission, target });
    return Promise.resolve(this.answer);
  }
}

const ORG = '0192f0a0-0000-7000-8000-0000000000c1';
const LOC = '0192f0a0-0000-7000-8000-0000000000c2';
const USER = '0192f0a0-0000-7000-8000-0000000000c3';
const PERIOD = { from: '2026-12-01', to: '2026-12-31' };

async function status(work: Promise<unknown>): Promise<number | string> {
  try {
    await work;
    return 'ok';
  } catch (error) {
    return error instanceof ApiError ? error.status : (error as Error).message;
  }
}

describe('gift card report permissions (FEAT-025 item 12)', () => {
  it('asks giftcard.read at the location, then at the organisation; without it 403', async () => {
    const checker = new Fixed('forbidden');
    const service = new GiftCardReportService(null, checker);
    expect(await status(service.location({ organisationId: ORG, locationId: LOC }, USER, PERIOD))).toBe(403);
    expect(await status(service.organisation({ organisationId: ORG }, USER, PERIOD))).toBe(403);
    expect(checker.asked).toEqual([
      { permission: 'giftcard.read', target: { organisationId: ORG, locationId: LOC } },
      { permission: 'giftcard.read', target: { organisationId: ORG } },
    ]);
  });

  it('out of scope is 404; granted goes on to read', async () => {
    const outside = new GiftCardReportService(null, new Fixed('out_of_scope'));
    expect(await status(outside.organisation({ organisationId: ORG }, USER, PERIOD))).toBe(404);
    const granted = new GiftCardReportService(null, new Fixed('granted'));
    expect(await status(granted.location({ organisationId: ORG, locationId: LOC }, USER, PERIOD))).toBe(
      'DATABASE_URL is not configured',
    );
  });
});
