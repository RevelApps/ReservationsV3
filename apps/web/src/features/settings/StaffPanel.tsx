import {
  FLOOR_STAFF_NEVER,
  PERMISSION_GROUPS,
  type PermissionKey,
  type StaffList,
  type StaffMember,
} from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';
import { Switch } from './controls';
import { useStaff } from './queries';

/**
 * Settings → Staff (FEAT-015; register DR-133, DR-152): the people of the
 * location with their role and, per person, permissions that differ from the
 * role. The server decides what may change (the ceiling, Floor Staff change
 * and cancel, never one's own); this screen reflects it.
 */

const ALL = PERMISSION_GROUPS.flatMap((g) => g.keys) as readonly PermissionKey[];
const permKey = (key: PermissionKey) => key.replace('.', '_');

/** The role's name in the staff language; an organisation's own role keeps its own name. */
export function useRoleName() {
  const { t } = useTranslation();
  return (role: { key: string; name: string }) => t(`settings.staff.roles.${role.key}`, { defaultValue: role.name });
}

export function StaffPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const staff = useStaff();
  const roleName = useRoleName();
  const [selected, setSelected] = useState<string | null>(null);
  if (staff.isPending) return <LoadingState />;
  if (staff.isError) return <ErrorState error={staff.error} onRetry={() => void staff.refetch()} />;
  const list = staff.data;
  const current = list.items.find((m) => m.membershipId === selected) ?? null;
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.nav.staff')}</h1>
          <p className="sub">{t('settings.staff.count', { count: list.items.length })}</p>
        </div>
        {readOnly ? <span className="pill neu">{t('settings.readOnly')}</span> : null}
      </div>
      <DockedLayout id="set-staff" empty={{ title: t('dock.staff.title'), body: t('dock.staff.body') }}>
        <div className="modegrid">
          <div className="card flush listscroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('settings.staff.person')}</th>
                  <th>{t('settings.staff.role')}</th>
                  <th>{t('settings.staff.permissions')}</th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((m) => (
                  <tr key={m.membershipId} className={selected === m.membershipId ? 'on' : undefined}>
                    <td>
                      <button type="button" className="btn-link rowname" onClick={() => setSelected(m.membershipId)}>
                        {m.name}
                      </button>
                      <span className="typesum">{m.email}</span>
                    </td>
                    <td className="t-sm">
                      {roleName(m.role)}
                      {m.scope === 'organisation' ? (
                        <span className="pill neu staffpill">{t('settings.staff.headOffice')}</span>
                      ) : null}
                      {m.status === 'invited' ? (
                        <span className="pill neu staffpill">{t('settings.staff.invited')}</span>
                      ) : null}
                    </td>
                    <td className="t-sm">
                      {t('settings.staff.ofPermissions', {
                        count: ALL.filter((key) => m.permissions.includes(key)).length,
                        total: ALL.length,
                      })}
                      {m.different > 0 ? (
                        <span className="pill cau staffpill">
                          {t('settings.staff.different', { count: m.different })}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {selected === null ? (
            <div className="introwrap">
              <StaffIntro />
            </div>
          ) : null}
        </div>
        {current ? (
          <SlideOver label={t('settings.nav.staff')} onClose={() => setSelected(null)}>
            <StaffEditor
              key={`${current.membershipId}:${current.version}`}
              member={current}
              list={list}
              readOnly={readOnly || !current.editable}
              onClose={() => setSelected(null)}
            />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </>
  );
}

function StaffIntro() {
  const { t } = useTranslation();
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('settings.staff.introBar')}</span>
      </div>
      <div className="edtitle">
        <h2>{t('settings.staff.introTitle')}</h2>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.staff.roleTitle')}</h3>
          <p className="t-sm ink2">{t('settings.staff.introRole')}</p>
        </div>
        <div className="edsec">
          <h3>{t('settings.staff.permissionsTitle')}</h3>
          <p className="t-sm ink2">{t('settings.staff.introPermissions')}</p>
        </div>
        <div className="edsec">
          <h3>{t('settings.staff.limitsTitle')}</h3>
          <p className="t-sm ink2">{t('settings.staff.introLimits')}</p>
        </div>
      </div>
    </div>
  );
}

function StaffEditor({
  member,
  list,
  readOnly,
  onClose,
}: {
  member: StaffMember;
  list: StaffList;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const queryClient = useQueryClient();
  const roleName = useRoleName();
  const { guard, panel } = useStepUp();
  const original = new Map(member.overrides.map((o) => [o.permission, o.granted]));
  const [roleKey, setRoleKey] = useState(member.role.key);
  const [overrides, setOverrides] = useState<Map<PermissionKey, boolean>>(original);

  const roles = list.roles.some((r) => r.key === member.role.key)
    ? list.roles
    : [{ ...member.role, permissions: member.roleDefaults }, ...list.roles];
  const role = roles.find((r) => r.key === roleKey) ?? { ...member.role, permissions: member.roleDefaults };
  const defaults = new Set(role.permissions);
  const floorStaff = role.key === 'floor_staff';
  const locked = (key: PermissionKey) => floorStaff && FLOOR_STAFF_NEVER.includes(key);
  const holds = (key: PermissionKey) => (overrides.has(key) ? overrides.get(key)! && !locked(key) : defaults.has(key));
  const differs = (key: PermissionKey) => overrides.has(key) && overrides.get(key) !== defaults.has(key);
  const different = ALL.filter(differs).length;
  const redundant = ALL.filter((key) => overrides.has(key) && !differs(key));
  const changedOverrides =
    original.size !== overrides.size || [...overrides].some(([key, value]) => original.get(key) !== value);
  const dirty = roleKey !== member.role.key || changedOverrides;

  const toggle = (key: PermissionKey) => {
    const next = new Map(overrides);
    const value = !holds(key);
    // The same as the role is no override: the permission "follows the role" again.
    if (value === defaults.has(key)) next.delete(key);
    else next.set(key, value);
    setOverrides(next);
  };

  const save = useMutation({
    mutationFn: () =>
      guard(async () => {
        let version = member.version;
        let saved = member;
        if (roleKey !== member.role.key) {
          saved = await api.setStaffRole(scope, member.membershipId, { version, roleKey });
          version = saved.version;
        }
        if (changedOverrides) {
          saved = await api.setStaffPermissions(scope, member.membershipId, {
            version,
            overrides: [...overrides].map(([permission, granted]) => ({ permission, granted })),
          });
        }
        return saved;
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['settings', scope.locationId] });
      toast.show(t('settings.saved'));
    },
    onError: async (error) => {
      if (error instanceof StepUpCancelled) return;
      if (isCode(error, 'STALE_VERSION')) {
        await queryClient.invalidateQueries({ queryKey: ['settings', scope.locationId] });
        toast.show(t('settings.stale'));
        return;
      }
      toast.show(t(errorKey(error)));
    },
  });

  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('settings.staff.edit')}</span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{member.name}</h2>
        <p className="meta">{member.email}</p>
      </div>
      <div className="pbody">
        {member.editable ? null : (
          <div className="secguide">
            {member.scope === 'organisation' ? t('settings.staff.notHere') : t('settings.staff.notYours')}
          </div>
        )}
        <div className="edsec">
          <h3>{t('settings.staff.roleTitle')}</h3>
          <div className="field">
            <label className="flabel" htmlFor="staff-role">
              {t('settings.staff.role')}
            </label>
            <select
              id="staff-role"
              value={roleKey}
              disabled={readOnly}
              onChange={(event) => setRoleKey(event.target.value)}
            >
              {roles.map((r) => (
                <option key={r.key} value={r.key}>
                  {roleName(r)}
                </option>
              ))}
            </select>
            <span className="hint">{t('settings.staff.roleHint')}</span>
          </div>
          {redundant.length > 0 ? (
            <div className="secguide" role="status">
              {t('settings.staff.redundant', {
                count: redundant.length,
                names: redundant.map((key) => t(`settings.staff.perm.${permKey(key)}.name`)).join(', '),
              })}
            </div>
          ) : null}
        </div>
        <div className="edsec">
          <h3>
            {t('settings.staff.permissionsTitle')}{' '}
            {different > 0 ? (
              <span className="pill cau">{t('settings.staff.different', { count: different })}</span>
            ) : (
              <span className="pill neu">{t('settings.staff.followsRole')}</span>
            )}
          </h3>
          <p className="sub">{t('settings.staff.permissionsSub')}</p>
          {different > 0 && !readOnly ? (
            <div className="rowflex staffreset">
              <button type="button" className="btn-secondary" onClick={() => setOverrides(new Map())}>
                <Icon name="undo" /> {t('settings.staff.reset', { role: roleName(role) })}
              </button>
            </div>
          ) : null}
          {PERMISSION_GROUPS.map((group) => (
            <div key={group.group} role="group" aria-label={t(`settings.staff.groups.${group.group}`)}>
              <p className="t-label staffgroup">{t(`settings.staff.groups.${group.group}`)}</p>
              {(group.keys as readonly PermissionKey[]).map((key) => {
                const name = t(`settings.staff.perm.${permKey(key)}.name`);
                const blocked = locked(key) || !list.grantable.includes(key);
                return (
                  <div key={key} className="linkrow">
                    <span className="tx">
                      <b>
                        {name}
                        {differs(key) ? (
                          <span className="pill cau staffpill">{t('settings.staff.differs')}</span>
                        ) : null}
                      </b>
                      <span>
                        {locked(key)
                          ? t('settings.staff.floorStaffNever')
                          : t(`settings.staff.perm.${permKey(key)}.hint`)}
                      </span>
                    </span>
                    <Switch
                      label={name}
                      checked={holds(key)}
                      disabled={readOnly || blocked}
                      onChange={() => toggle(key)}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {panel}
      </div>
      {readOnly ? null : (
        <div className="pfoot">
          <span />
          <button
            type="button"
            className="btn-primary"
            disabled={!dirty || save.isPending}
            onClick={() => save.mutate()}
          >
            {t('settings.save')}
          </button>
        </div>
      )}
    </div>
  );
}
