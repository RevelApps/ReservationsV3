import {
  FLOOR_STAFF_NEVER,
  type Locale,
  PERMISSION_GROUPS,
  type PermissionKey,
  type StaffList,
  type StaffMember,
} from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';
import { Switch, TextInput } from './controls';
import { useSettingsKey, useStaff } from './queries';

/**
 * Settings → Staff (FEAT-015; register DR-133, DR-152; FEAT-024 P11,
 * prototype v48 `SCR.staff` / `staffEditor`, DR-161 ah): the people of the
 * location with their role, an Active switch and, per person, permissions
 * that differ from the role. Every change is saved on its own (autosave);
 * a new PIN is shown once; Delete revokes the access; "Staff member +"
 * sends an invitation. The server decides what may change (the ceiling,
 * Floor Staff change and cancel, never one's own, the step-up).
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
  const flip = useStaffActive();
  if (staff.isPending) return <LoadingState />;
  if (staff.isError) return <ErrorState error={staff.error} onRetry={() => void staff.refetch()} />;
  const list = staff.data;
  const current = list.items.find((m) => m.membershipId === selected) ?? null;
  const active = list.items.filter((m) => m.status === 'active').length;
  const add = readOnly ? null : (
    <button type="button" className="btn-primary" onClick={() => setSelected('new')}>
      {t('settings.staff.add')} <Icon name="plus" />
    </button>
  );
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.nav.staff')}</h1>
          <p className="sub">{t('settings.staff.activeOf', { active, total: list.items.length })}</p>
        </div>
        {readOnly ? <span className="pill neu">{t('settings.readOnly')}</span> : add}
      </div>
      <div className="secguide">{t('settings.staff.banner')}</div>
      <DockedLayout
        id="set-staff"
        empty={{ title: t('dock.staff.title'), body: t('dock.staff.body'), action: add ?? undefined }}
      >
        <div className="modegrid">
          <div className="card flush listscroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('settings.staff.name')}</th>
                  <th>{t('settings.staff.role')}</th>
                  <th>{t('settings.staff.email')}</th>
                  <th>{t('settings.staff.permissions')}</th>
                  <th>{t('settings.staff.activeCol')}</th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((m) => (
                  <tr
                    key={m.membershipId}
                    className={selected === m.membershipId ? 'on' : undefined}
                    onClick={() => setSelected(m.membershipId)}
                  >
                    <td>
                      <button
                        type="button"
                        className="btn-link rowname"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(m.membershipId);
                        }}
                      >
                        {m.name}
                      </button>
                      {m.status === 'active' && !m.hasPin ? (
                        <span className="pill neg staffpill">{t('settings.staff.noPin')}</span>
                      ) : null}
                    </td>
                    <td className="t-sm">
                      <span className="pill neu">{roleName(m.role)}</span>
                      {m.scope === 'organisation' ? (
                        <span className="pill neu staffpill">{t('settings.staff.headOffice')}</span>
                      ) : null}
                    </td>
                    <td className="t-sm ink2">{m.email}</td>
                    <td className="t-sm ink2 mono">
                      {ALL.filter((key) => m.permissions.includes(key)).length}/{ALL.length}
                      {m.different > 0 ? (
                        <span className="pill cau staffpill">{t('settings.staff.differs')}</span>
                      ) : null}
                    </td>
                    <td style={{ width: 96 }} onClick={(e) => e.stopPropagation()}>
                      {m.status === 'invited' ? (
                        <span className="pill neu">{t('settings.staff.invited')}</span>
                      ) : m.editable && !readOnly ? (
                        <Switch
                          label={t('settings.staff.activeNamed', { name: m.name })}
                          checked={m.status === 'active'}
                          disabled={flip.isPending}
                          onChange={() => flip.mutate(m)}
                        />
                      ) : (
                        <span className={`pill ${m.status === 'active' ? 'pos' : 'neu'}`}>
                          {t(m.status === 'active' ? 'settings.staff.on' : 'settings.staff.off')}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {flip.panel}
          </div>
          {selected === null ? (
            <div className="introwrap">
              <StaffIntro />
            </div>
          ) : null}
        </div>
        {selected === 'new' ? (
          <SlideOver label={t('settings.nav.staff')} onClose={() => setSelected(null)}>
            <InviteEditor list={list} onClose={() => setSelected(null)} />
          </SlideOver>
        ) : current ? (
          <SlideOver label={t('settings.nav.staff')} onClose={() => setSelected(null)}>
            <StaffEditor
              key={current.membershipId}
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

/** Puts the answered member into the list, so the next change carries the new version. */
function usePutMember() {
  const queryClient = useQueryClient();
  const key = useSettingsKey('staff');
  return (member: StaffMember) =>
    queryClient.setQueryData<StaffList>(key, (list) =>
      list ? { ...list, items: list.items.map((m) => (m.membershipId === member.membershipId ? member : m)) } : list,
    );
}

/** The problems of a staff change: a stale version reloads, a cancelled step-up says nothing. */
function useStaffProblem() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const key = useSettingsKey('staff');
  return async (error: unknown) => {
    if (error instanceof StepUpCancelled) return;
    if (isCode(error, 'STALE_VERSION')) {
      await queryClient.invalidateQueries({ queryKey: key });
      toast.show(t('settings.stale'));
      return;
    }
    toast.show(
      t(`settings.staff.errors.${(error as { code?: string }).code ?? ''}`, { defaultValue: t(errorKey(error)) }),
    );
  };
}

/** The Active switch (prototype `staffToggle`): off = the PIN and sign-in stop working, the history stays. */
function useStaffActive() {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const put = usePutMember();
  const problem = useStaffProblem();
  const { guard, panel } = useStepUp();
  const mutation = useMutation({
    mutationFn: (m: StaffMember) =>
      guard(() => api.setStaffActive(scope, m.membershipId, { active: m.status !== 'active', version: m.version })),
    onSuccess: (next) => {
      put(next);
      toast.show(
        t(next.status === 'active' ? 'settings.staff.canSignIn' : 'settings.staff.cannotSignIn', { name: next.name }),
      );
    },
    onError: problem,
  });
  return { mutate: mutation.mutate, isPending: mutation.isPending, panel };
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('') || '?';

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

/** "Staff member +": an invitation by e-mail with the role; the person sets their own password and PIN. */
function InviteEditor({ list, onClose }: { list: StaffList; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { location } = useCurrent();
  const toast = useToast();
  const queryClient = useQueryClient();
  const key = useSettingsKey('staff');
  const roleName = useRoleName();
  const problem = useStaffProblem();
  const { guard, panel } = useStepUp();
  const fallback = list.roles.find((r) => r.key === 'floor_staff') ?? list.roles[0];
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [email, setEmail] = useState('');
  const [roleKey, setRoleKey] = useState(fallback?.key ?? '');
  const name = `${first.trim()} ${last.trim()}`.trim();
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const missing = !first.trim() || !last.trim() ? 'name' : !emailOk ? 'email' : null;
  const role = list.roles.find((r) => r.key === roleKey);
  const invite = useMutation({
    mutationFn: () =>
      guard(() =>
        api.inviteStaff(location.organisationId, {
          email: email.trim(),
          name,
          roleKey,
          locationId: location.id,
          locale: (i18n.resolvedLanguage ?? 'nl') as Locale,
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
      toast.show(t('settings.staff.invitedToast', { email: email.trim() }));
      onClose();
    },
    onError: problem,
  });
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">
          {missing ? (
            <span className="err">
              {t(missing === 'name' ? 'settings.staff.needName' : 'settings.staff.needEmail')}
            </span>
          ) : (
            t('settings.staff.readyToInvite')
          )}
        </span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <div className="rowflex" style={{ minWidth: 0 }}>
          <span className="av" style={{ width: 40, height: 40 }}>
            {initials(name)}
          </span>
          <div style={{ minWidth: 0 }}>
            <h2>{name || t('settings.staff.newPerson')}</h2>
            <p className="meta">{role ? roleName(role) : ''}</p>
          </div>
        </div>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>
            {t('settings.staff.s1')} <span className="pill sig">{t('settings.staff.required')}</span>
          </h3>
          <p className="sub">{t('settings.staff.s1sub')}</p>
          <div className="fgrid2">
            <TextInput
              label={t('settings.staff.first')}
              required
              maxLength={60}
              value={first}
              invalid={!first.trim()}
              onChange={setFirst}
            />
            <TextInput
              label={t('settings.staff.last')}
              required
              maxLength={60}
              value={last}
              invalid={!last.trim()}
              onChange={setLast}
            />
          </div>
          <TextInput
            label={t('settings.staff.email')}
            type="email"
            required
            maxLength={254}
            value={email}
            invalid={email !== '' && !emailOk}
            onChange={setEmail}
          />
          <p className="t-sm ink3">{t('settings.staff.inviteHint')}</p>
        </div>
        <div className="edsec">
          <h3>{t('settings.staff.s2')}</h3>
          <div className="field">
            <label className="flabel" htmlFor="invite-role">
              {t('settings.staff.role')}
            </label>
            <select id="invite-role" value={roleKey} onChange={(e) => setRoleKey(e.target.value)}>
              {list.roles.map((r) => (
                <option key={r.key} value={r.key}>
                  {roleName(r)}
                </option>
              ))}
            </select>
          </div>
        </div>
        {panel}
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.staff.inviteFoot')}</span>
        <button
          type="button"
          className="btn-primary"
          disabled={missing !== null || !roleKey || invite.isPending}
          onClick={() => invite.mutate()}
        >
          <Icon name="mail" /> {t('settings.staff.sendInvite')}
        </button>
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
  const key = useSettingsKey('staff');
  const roleName = useRoleName();
  const put = usePutMember();
  const problem = useStaffProblem();
  const flip = useStaffActive();
  const { guard, panel } = useStepUp();
  const [pin, setPin] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const overrides = new Map(member.overrides.map((o) => [o.permission, o.granted]));
  const roles = list.roles.some((r) => r.key === member.role.key)
    ? list.roles
    : [{ ...member.role, permissions: member.roleDefaults }, ...list.roles];
  const defaults = new Set(member.roleDefaults);
  const floorStaff = member.role.key === 'floor_staff';
  const locked = (k: PermissionKey) => floorStaff && FLOOR_STAFF_NEVER.includes(k);
  const holds = (k: PermissionKey) => member.permissions.includes(k);
  const differs = (k: PermissionKey) => overrides.has(k) && overrides.get(k) !== defaults.has(k);
  const different = member.different;
  const redundant = ALL.filter((k) => overrides.has(k) && !differs(k));
  const count = ALL.filter(holds).length;

  // Autosave (DR-161 b): every change is its own version-checked request.
  const save = useMutation({
    mutationFn: (change: { roleKey: string } | { overrides: Map<PermissionKey, boolean> }) =>
      guard(() =>
        'roleKey' in change
          ? api.setStaffRole(scope, member.membershipId, { version: member.version, roleKey: change.roleKey })
          : api.setStaffPermissions(scope, member.membershipId, {
              version: member.version,
              overrides: [...change.overrides].map(([permission, granted]) => ({ permission, granted })),
            }),
      ),
    onSuccess: (next, change) => {
      put(next);
      if ('roleKey' in change)
        toast.show(t('settings.staff.followsNow', { name: next.name, role: roleName(next.role) }));
    },
    onError: problem,
  });
  const toggle = (k: PermissionKey) => {
    const next = new Map(overrides);
    const value = !holds(k);
    // The same as the role is no override: the permission "follows the role" again.
    if (value === defaults.has(k)) next.delete(k);
    else next.set(k, value);
    save.mutate({ overrides: next });
  };
  const newPin = useMutation({
    mutationFn: () => guard(() => api.newStaffPin(scope, member.membershipId, { version: member.version })),
    onSuccess: (result) => {
      put(result.member);
      setPin(result.pin);
    },
    onError: problem,
  });
  const remove = useMutation({
    mutationFn: () => guard(() => api.revokeMembership(member.membershipId)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
      toast.show(t('settings.staff.removed', { name: member.name }));
      onClose();
    },
    onError: async (error) => {
      setConfirming(false);
      await problem(error);
    },
  });
  const busy = save.isPending || newPin.isPending || remove.isPending || flip.isPending;
  const canPin = !readOnly && member.status === 'active';

  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved" aria-live="polite">
          {busy ? t('settings.autosave.saving') : t('settings.hours2.allSaved')}
        </span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <div className="spread">
          <div className="rowflex" style={{ minWidth: 0 }}>
            <span className="av" style={{ width: 40, height: 40 }}>
              {initials(member.name)}
            </span>
            <div style={{ minWidth: 0 }}>
              <h2>{member.name}</h2>
              <p className="meta">
                {roleName(member.role)} · {t('settings.staff.ofPermissions', { count, total: ALL.length })}
              </p>
            </div>
          </div>
          <span className={`pill ${member.status === 'active' ? 'pos' : 'neu'}`}>
            {t(
              member.status === 'active'
                ? 'settings.staff.on'
                : member.status === 'invited'
                  ? 'settings.staff.invited'
                  : 'settings.staff.off',
            )}
          </span>
        </div>
      </div>
      <div className="pbody">
        {member.editable ? null : (
          <div className="secguide">
            {member.scope === 'organisation' ? t('settings.staff.notHere') : t('settings.staff.notYours')}
          </div>
        )}
        <div className="edsec">
          <h3>{t('settings.staff.s1')}</h3>
          <p className="sub">{t('settings.staff.s1sub')}</p>
          <TextInput label={t('settings.staff.fullName')} value={member.name} disabled onChange={() => undefined} />
          <TextInput label={t('settings.staff.email')} value={member.email} disabled onChange={() => undefined} />
          <p className="t-sm ink3">{t('settings.staff.ownAccount')}</p>
        </div>
        <div className="edsec">
          <h3>{t('settings.staff.s2')}</h3>
          <p className="sub">{t('settings.staff.s2sub')}</p>
          <div className="field">
            <label className="flabel" htmlFor="staff-role">
              {t('settings.staff.role')}
            </label>
            <select
              id="staff-role"
              value={member.role.key}
              disabled={readOnly || save.isPending}
              onChange={(event) => save.mutate({ roleKey: event.target.value })}
            >
              {roles.map((r) => (
                <option key={r.key} value={r.key}>
                  {roleName(r)}
                </option>
              ))}
            </select>
            <span className="hint">{t('settings.staff.roleHint')}</span>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.staff.pinTitle')}</b>
              <span>{t(member.hasPin ? 'settings.staff.pinSet' : 'settings.staff.pinMissing')}</span>
            </span>
            {canPin ? (
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => newPin.mutate()}>
                <Icon name="keypad" /> {t('settings.staff.newPin')}
              </button>
            ) : null}
          </div>
          {pin ? (
            <div className="secguide staffpin" role="status">
              <b>{t('settings.staff.pinShown', { name: member.name })}</b>
              <span className="mono staffpin-code">{pin}</span>
              <span>{t('settings.staff.pinOnce')}</span>
            </div>
          ) : null}
          {member.status === 'invited' ? null : (
            <div className="linkrow">
              <span className="tx">
                <b>{t('settings.staff.accessTitle')}</b>
                <span>{t('settings.staff.accessHint')}</span>
              </span>
              <Switch
                label={t('settings.staff.accessTitle')}
                checked={member.status === 'active'}
                disabled={readOnly || busy}
                onChange={() => flip.mutate(member)}
              />
            </div>
          )}
        </div>
        <div className="edsec">
          <h3>
            {t('settings.staff.s3')}{' '}
            {different > 0 ? (
              <span className="pill cau">{t('settings.staff.different', { count: different })}</span>
            ) : (
              <span className="pill neu">{t('settings.staff.followsRole')}</span>
            )}
          </h3>
          <p className="sub">{t('settings.staff.permissionsSub')}</p>
          {redundant.length > 0 ? (
            <div className="secguide" role="status">
              {t('settings.staff.redundant', {
                count: redundant.length,
                names: redundant.map((k) => t(`settings.staff.perm.${permKey(k)}.name`)).join(', '),
              })}
            </div>
          ) : null}
          {different > 0 && !readOnly ? (
            <div className="rowflex staffreset">
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => save.mutate({ overrides: new Map() })}
              >
                <Icon name="undo" /> {t('settings.staff.reset', { role: roleName(member.role) })}
              </button>
            </div>
          ) : null}
          {PERMISSION_GROUPS.map((group) => (
            <div key={group.group} role="group" aria-label={t(`settings.staff.groups.${group.group}`)}>
              <p className="t-label staffgroup">{t(`settings.staff.groups.${group.group}`)}</p>
              {(group.keys as readonly PermissionKey[]).map((k) => {
                const name = t(`settings.staff.perm.${permKey(k)}.name`);
                const blocked = locked(k) || !list.grantable.includes(k);
                return (
                  <div key={k} className="linkrow">
                    <span className="tx">
                      <b>
                        {name}
                        {differs(k) ? <span className="pill cau staffpill">{t('settings.staff.differs')}</span> : null}
                      </b>
                      <span>
                        {locked(k) ? t('settings.staff.floorStaffNever') : t(`settings.staff.perm.${permKey(k)}.hint`)}
                      </span>
                    </span>
                    <Switch
                      label={name}
                      checked={holds(k)}
                      disabled={readOnly || blocked || busy}
                      onChange={() => toggle(k)}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {panel}
        {flip.panel}
      </div>
      <div className="pfoot">
        {canPin ? (
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => newPin.mutate()}>
            <Icon name="keypad" /> {t('settings.staff.newPin')}
          </button>
        ) : null}
        {readOnly ? null : confirming ? (
          <span className="rowflex" role="group" aria-label={t('settings.staff.confirmRemove', { name: member.name })}>
            <span className="t-sm">{t('settings.staff.confirmRemove', { name: member.name })}</span>
            <button type="button" className="btn-danger" disabled={busy} onClick={() => remove.mutate()}>
              {t('settings.staff.yesRemove')}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setConfirming(false)}>
              {t('settings.staff.keep')}
            </button>
          </span>
        ) : (
          <button type="button" className="btn-danger" disabled={busy} onClick={() => setConfirming(true)}>
            <Icon name="trash" /> {t('settings.staff.remove')}
          </button>
        )}
        <span className="mtd">
          {t(member.hasPin ? 'settings.staff.pinSetShort' : 'settings.staff.pinMissingShort')}
        </span>
      </div>
    </div>
  );
}
