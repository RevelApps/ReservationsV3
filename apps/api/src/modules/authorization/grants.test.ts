import { PERMISSION_KEYS, STANDARD_ROLE_KEYS } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { documentedMatrix } from '../../../test/support/authz';
import type { Permission } from '../tenancy/access';
import { covering, decideFrom, type Grant, permissionsAt, reachFrom } from './grants';

// The decision rules of block B06 on plain grants (the database part is
// covered by the integration and security suites).

const ORG = 'org-a';
const OTHER = 'org-b';
const L1 = 'loc-1';
const L2 = 'loc-2';

function grant(organisationId: string | null, locationId: string | null, permissions: Permission[]): Grant {
  return {
    membershipId: `${organisationId}-${locationId}-${permissions.join()}`,
    organisationId,
    locationId,
    role: { key: 'test', name: 'Test' },
    scopeType: organisationId === null ? 'platform' : locationId === null ? 'organisation' : 'location',
    permissions: new Set(permissions),
  };
}

describe('decideFrom (401/403/404 semantics, acceptance 1)', () => {
  it('no membership in the organisation → out of scope (404)', () => {
    expect(decideFrom([], 'location.read', { organisationId: ORG })).toBe('out_of_scope');
    expect(decideFrom([grant(OTHER, null, ['location.read'])], 'location.read', { organisationId: ORG })).toBe(
      'out_of_scope',
    );
  });

  it('in scope without the permission → forbidden (403); with it → granted', () => {
    const host = [grant(ORG, L1, ['reservation.read'])];
    expect(decideFrom(host, 'settings.modify', { organisationId: ORG, locationId: L1 })).toBe('forbidden');
    expect(decideFrom(host, 'reservation.read', { organisationId: ORG, locationId: L1 })).toBe('granted');
  });

  it('another location of the same organisation is not the user’s to see (404)', () => {
    const host = [grant(ORG, L1, ['reservation.read'])];
    expect(decideFrom(host, 'reservation.read', { organisationId: ORG, locationId: L2 })).toBe('out_of_scope');
  });

  it('an organisation-level target needs an organisation-wide grant; location grants alone → 403', () => {
    const manager = [grant(ORG, L1, ['location.read', 'user.manage'])];
    expect(decideFrom(manager, 'location.read', { organisationId: ORG })).toBe('forbidden');
    const admin = [grant(ORG, null, ['location.manage'])];
    expect(decideFrom(admin, 'location.manage', { organisationId: ORG })).toBe('granted');
  });

  it('an organisation-wide grant covers every location of its organisation and none of another (acceptance 6)', () => {
    const admin = [grant(ORG, null, ['reservation.create'])];
    for (const locationId of [L1, L2]) {
      expect(decideFrom(admin, 'reservation.create', { organisationId: ORG, locationId })).toBe('granted');
    }
    expect(decideFrom(admin, 'reservation.create', { organisationId: OTHER, locationId: L1 })).toBe('out_of_scope');
  });

  it('a platform grant covers every organisation; without the permission it is forbidden, not hidden', () => {
    const support = [grant(null, null, ['reservation.read'])];
    expect(decideFrom(support, 'reservation.read', { organisationId: OTHER, locationId: L2 })).toBe('granted');
    expect(decideFrom(support, 'guest.export', { organisationId: OTHER })).toBe('forbidden');
  });

  it('permissions of several memberships add up at a location they all cover', () => {
    const grants = [grant(ORG, null, ['report.read']), grant(ORG, L1, ['table.assign'])];
    expect(decideFrom(grants, 'report.read', { organisationId: ORG, locationId: L1 })).toBe('granted');
    expect(decideFrom(grants, 'table.assign', { organisationId: ORG, locationId: L1 })).toBe('granted');
    expect(decideFrom(grants, 'table.assign', { organisationId: ORG, locationId: L2 })).toBe('forbidden');
  });
});

describe('reachFrom (perLocation routes)', () => {
  it('all with an organisation-wide or platform grant', () => {
    expect(reachFrom([grant(ORG, null, ['location.read'])], 'location.read', ORG)).toEqual({
      decision: 'granted',
      reach: 'all',
    });
    expect(reachFrom([grant(null, null, ['location.read'])], 'location.read', ORG)).toEqual({
      decision: 'granted',
      reach: 'all',
    });
  });

  it('the locations of location grants that hold the permission', () => {
    const grants = [grant(ORG, L1, ['location.read']), grant(ORG, L2, ['reservation.read'])];
    expect(reachFrom(grants, 'location.read', ORG)).toEqual({ decision: 'granted', reach: [L1] });
  });

  it('forbidden in scope without the permission; out of scope otherwise', () => {
    expect(reachFrom([grant(ORG, L1, ['reservation.read'])], 'user.manage', ORG)).toEqual({ decision: 'forbidden' });
    expect(reachFrom([grant(OTHER, null, ['user.manage'])], 'user.manage', ORG)).toEqual({ decision: 'out_of_scope' });
  });
});

describe('permissionsAt and covering (role ceiling, register DR-46)', () => {
  it('collects the permissions that apply at a target, never those of other places', () => {
    const grants = [
      grant(ORG, null, ['report.read']),
      grant(ORG, L1, ['user.manage']),
      grant(OTHER, null, ['guest.export']),
    ];
    expect([...permissionsAt(grants, { organisationId: ORG, locationId: L1 })].sort()).toEqual([
      'report.read',
      'user.manage',
    ]);
    expect([...permissionsAt(grants, { organisationId: ORG })]).toEqual(['report.read']);
    expect(covering(grants, { organisationId: ORG, locationId: L2 })).toHaveLength(1);
  });
});

describe('the contracts follow the matrix document', () => {
  it('PERMISSION_KEYS lists every permission of AUTHORIZATION-MATRIX.md, in its order', () => {
    const matrix = documentedMatrix();
    expect([...matrix.get('floor_staff')!.keys()]).toEqual([...PERMISSION_KEYS]);
    expect([...matrix.keys()]).toEqual([...STANDARD_ROLE_KEYS]);
  });

  it('Floor Staff may serve and read, and nothing that creates, changes or cancels (decision B3)', () => {
    const floor = documentedMatrix().get('floor_staff')!;
    expect(floor.get('reservation.service')).toBe('allowed');
    for (const key of ['reservation.create', 'reservation.modify', 'reservation.cancel', 'table.assign'] as const) {
      expect(floor.get(key), key).toBe('denied');
    }
  });
});
