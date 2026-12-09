import { type Locale, MENU_LIMITS, type Menu } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { API_BASE } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { formatDateTime } from '../../lib/i18n';
import { DockedLayout } from '../../ui/Docked';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { describeProblem } from '../reservations/labels';
import { useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { Problems, SavedState, Switch } from './controls';
import { NotYet } from './parts';

const bodyOf = (m: Menu) => ({ name: m.name, description: m.description, published: m.published });
const mb = (bytes: number) => (bytes / 1048576).toLocaleString(undefined, { maximumFractionDigits: 1 });

/**
 * Settings → Menus as in the prototype v48 (FEAT-024 P9, `SCR.menus`;
 * register DR-161 ab): the restaurant's cards as PDF in their order, with a
 * docked editor — title and line (saved when a field is left, with the
 * version), the file (checked for viruses before anyone sees it) and where
 * the card shows. Only a card with a clean file can be published; the
 * server and the database refuse anything else.
 */
export function MenusPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const queryClient = useQueryClient();
  const key = ['settings', scope.locationId, 'menus'];
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.menus(scope),
    // While a file is being checked, look again shortly.
    refetchInterval: (q) => (q.state.data?.items.some((m) => m.file?.scanStatus === 'quarantined') ? 2000 : false),
  });
  const [selected, setSelected] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.createMenu(scope, { name: t('settings.menus.newName') }),
    onSuccess: async (menu) => {
      await queryClient.invalidateQueries({ queryKey: key });
      setSelected(menu.id);
    },
    onError: (error) => toast.show(describeProblem(error, t).messages.join(' ')),
  });
  const reorder = useMutation({
    mutationFn: (ids: string[]) => api.reorderMenus(scope, ids),
    onSuccess: (list) => queryClient.setQueryData(key, list),
    onError: async (error) => {
      toast.show(describeProblem(error, t).messages.join(' '));
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const menus = query.data.items;
  const current = menus.find((m) => m.id === selected) ?? null;
  const move = (i: number, d: number) => {
    const ids = menus.map((m) => m.id);
    const [id] = ids.splice(i, 1);
    ids.splice(i + d, 0, id!);
    reorder.mutate(ids);
  };
  const add = readOnly ? undefined : (
    <button
      type="button"
      className="btn-primary"
      disabled={create.isPending || menus.length >= MENU_LIMITS.perLocation}
      onClick={() => create.mutate()}
    >
      {t('settings.menus.add')} <Icon name="plus" />
    </button>
  );
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.menus.title')}</h1>
          <p className="sub">
            {t('settings.menus.counts', { count: menus.length, live: menus.filter((m) => m.published).length })}
          </p>
        </div>
        {add}
      </div>
      <div className="secguide">{t('settings.menus.guide')}</div>
      <DockedLayout
        id="set-menus"
        empty={{ title: t('settings.menus.emptyTitle'), body: t('settings.menus.emptyBody'), action: add }}
      >
        <div className="modegrid">
          <div className="card flush listscroll">
            <table className="tbl">
              <caption className="sr-only">{t('settings.menus.title')}</caption>
              <thead>
                <tr>
                  <th scope="col" style={{ width: 44 }}>
                    <span className="sr-only">{t('settings.menus.order')}</span>
                  </th>
                  <th scope="col">{t('settings.menus.col.name')}</th>
                  <th scope="col">{t('settings.menus.col.file')}</th>
                  <th scope="col">{t('settings.menus.col.updated')}</th>
                  <th scope="col">{t('settings.menus.col.views')}</th>
                  <th scope="col">{t('settings.menus.col.status')}</th>
                </tr>
              </thead>
              <tbody>
                {menus.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <div className="empty">
                        <b>{t('settings.menus.none')}</b>
                        {t('settings.menus.noneBody')}
                      </div>
                    </td>
                  </tr>
                ) : (
                  menus.map((m, i) => (
                    <tr key={m.id} className={selected === m.id ? 'on' : undefined} onClick={() => setSelected(m.id)}>
                      <td onClick={(e) => e.stopPropagation()}>
                        <span className="ordbtn">
                          <button
                            type="button"
                            aria-label={t('settings.menus.up', { name: m.name })}
                            disabled={readOnly || i === 0 || reorder.isPending}
                            onClick={() => move(i, -1)}
                          >
                            <Icon name="chevup" />
                          </button>
                          <button
                            type="button"
                            aria-label={t('settings.menus.down', { name: m.name })}
                            disabled={readOnly || i === menus.length - 1 || reorder.isPending}
                            onClick={() => move(i, 1)}
                          >
                            <Icon name="chev" />
                          </button>
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="rowlink"
                          aria-current={selected === m.id ? 'true' : undefined}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected(m.id);
                          }}
                        >
                          <b>{m.name}</b>
                        </button>
                        {m.description ? (
                          <div className="t-sm ink3 ellipsis" style={{ maxWidth: '32ch' }}>
                            {m.description}
                          </div>
                        ) : null}
                      </td>
                      <td className="ink2 t-sm">
                        {m.file ? m.file.name : <span className="cau">{t('settings.menus.noFile')}</span>}
                      </td>
                      <td className="ink2 t-sm">
                        <Updated at={m.updatedAt} />
                      </td>
                      <td className="mono ink2">{m.viewsMonth || '—'}</td>
                      <td>
                        <span className={`pill ${m.published ? 'pos' : 'neu'}`}>
                          {t(m.published ? 'settings.menus.published' : 'settings.menus.hidden')}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
        {current ? (
          <SlideOver label={current.name} onClose={() => setSelected(null)}>
            <MenuEditor key={current.id} menu={current} readOnly={readOnly} onClose={() => setSelected(null)} />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </>
  );
}

function Updated({ at }: { at: string }) {
  const { i18n } = useTranslation();
  return <>{formatDateTime(at, (i18n.resolvedLanguage ?? 'nl') as Locale)}</>;
}

function MenuEditor({ menu, readOnly, onClose }: { menu: Menu; readOnly: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { location } = useCurrent();
  const auto = useAutosave(menu);
  const [name, setName] = useState(menu.name);
  const [description, setDescription] = useState(menu.description ?? '');
  const [uploading, setUploading] = useState(false);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const key = ['settings', scope.locationId, 'menus'];
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const send = (change: Partial<ReturnType<typeof bodyOf>>) =>
    auto.save(async (current) => {
      const saved = await api.updateMenu(scope, current.id, {
        ...bodyOf(current),
        ...change,
        version: current.version,
      });
      void refresh();
      return saved;
    });
  const commitText = () => {
    const n = name.trim();
    const d = description.trim() || null;
    const stored = auto.latest.current ?? menu;
    if (!n || (n === stored.name && d === stored.description)) return;
    void send({ name: n, description: d });
  };
  const choose = async (file: File | undefined) => {
    if (input.current) input.current.value = '';
    if (!file) return;
    // The same checks as the server (which decides): a .pdf of at most 10 MB, not empty.
    if (!file.size) return setFileProblem(t('settings.menus.fileEmpty'));
    if (file.size > MENU_LIMITS.fileBytes)
      return setFileProblem(t('settings.menus.fileLarge', { size: mb(file.size) }));
    if (!/\.pdf$/i.test(file.name) || (file.type && file.type !== 'application/pdf'))
      return setFileProblem(t('settings.menus.fileType'));
    setFileProblem(null);
    setUploading(true);
    try {
      await api.uploadMenuFile(scope, menu.id, file);
      await refresh();
      toast.show(t('settings.menus.uploaded', { name: file.name }));
    } catch (error) {
      setFileProblem(describeProblem(error, t).messages.join(' '));
    } finally {
      setUploading(false);
    }
  };
  const remove = async () => {
    try {
      await api.removeMenu(scope, menu.id);
      await refresh();
      toast.show(t('settings.menus.removed', { name: menu.name }));
      onClose();
    } catch (error) {
      toast.show(describeProblem(error, t).messages.join(' '));
    }
  };
  const file = menu.file;
  const scan = file?.scanStatus;
  const fileUrl = `${API_BASE}/orgs/${encodeURIComponent(scope.organisationId)}/locations/${encodeURIComponent(scope.locationId)}/menus/${menu.id}/file`;
  const live = menu.published;
  return (
    <div className="edcard">
      <div className="edbar">
        {file ? (
          <SavedState saving={auto.saving || uploading} error={null} creating={false} />
        ) : (
          <span className="saved">{t('settings.menus.noFileYet')}</span>
        )}
        <button
          type="button"
          className="icbtn"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <div className="spread">
          <div style={{ minWidth: 0 }}>
            <h2>{menu.name}</h2>
            <p className="meta">
              {file
                ? t('settings.menus.meta', { file: file.name, size: mb(file.sizeBytes) })
                : t('settings.menus.noUpload')}
            </p>
          </div>
          <span className={`pill ${live ? 'pos' : 'neu'}`}>
            {t(live ? 'settings.menus.published' : 'settings.menus.hidden')}
          </span>
        </div>
      </div>
      <div className="pbody">
        <Problems messages={auto.problem} />
        <div className="edsec">
          <h3>
            {t('settings.menus.sec1')} <span className="pill sig">{t('settings.emails.required')}</span>
          </h3>
          <p className="sub">{t('settings.menus.sec1Sub')}</p>
          <div className="field">
            <label htmlFor="menu-name">
              {t('settings.menus.name')}
              <span className="req">*</span>
            </label>
            <input
              id="menu-name"
              type="text"
              maxLength={80}
              value={name}
              disabled={readOnly}
              className={name.trim() ? undefined : 'bad'}
              onChange={(e) => setName(e.target.value)}
              onBlur={commitText}
            />
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="menu-desc">{t('settings.menus.description')}</label>
            <textarea
              id="menu-desc"
              maxLength={200}
              value={description}
              disabled={readOnly}
              placeholder={t('settings.menus.descriptionPlaceholder')}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={commitText}
            />
            <span className="hint">{t('settings.menus.descriptionHint')}</span>
          </div>
        </div>
        <div className="edsec">
          <h3>
            {t('settings.menus.sec2')} <span className="pill sig">{t('settings.emails.required')}</span>
          </h3>
          <p className="sub">{t('settings.menus.sec2Sub')}</p>
          {file ? (
            <div className="filerow">
              <span className="fileic">PDF</span>
              <span className="fx">
                <b>{file.name}</b>
                <span>
                  {t('settings.menus.fileLine', { size: mb(file.sizeBytes) })} · {t(`settings.menus.scan.${scan}`)}
                </span>
              </span>
              {scan === 'clean' ? (
                <a className="btn-text" href={fileUrl} target="_blank" rel="noopener noreferrer">
                  <Icon name="eye" /> {t('settings.menus.view')}
                </a>
              ) : null}
            </div>
          ) : null}
          {readOnly ? null : (
            <label
              className={file ? 'btn-secondary' : 'drop'}
              style={file ? { marginTop: 10, cursor: 'pointer' } : undefined}
            >
              <Icon name="upload" />
              {file ? (
                ` ${t('settings.menus.replace')}`
              ) : (
                <>
                  <b>{t('settings.menus.choose')}</b>
                  <span>{t('settings.menus.chooseHint')}</span>
                </>
              )}
              <input
                ref={input}
                type="file"
                accept="application/pdf,.pdf"
                className="sr-only"
                disabled={uploading}
                aria-label={t(file ? 'settings.menus.replace' : 'settings.menus.choose')}
                onChange={(e) => void choose(e.target.files?.[0])}
              />
            </label>
          )}
          {uploading ? <p className="hint">{t('settings.menus.uploading')}</p> : null}
          {fileProblem ? (
            <p className="field-error" role="alert">
              {fileProblem}
            </p>
          ) : null}
        </div>
        <div className="edsec">
          <h3>{t('settings.menus.sec3')}</h3>
          <p className="sub">{t('settings.menus.sec3Sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.menus.publish')}</b>
              <span>{scan === 'clean' ? t('settings.menus.publishHint') : t('settings.menus.publishNeedsFile')}</span>
            </span>
            <Switch
              label={t('settings.menus.active', { name: menu.name })}
              checked={live}
              disabled={readOnly || (!live && scan !== 'clean')}
              onChange={(v) =>
                void send({ published: v }).then((saved) => {
                  if (saved)
                    toast.show(t(v ? 'settings.menus.nowOnline' : 'settings.menus.nowHidden', { name: menu.name }));
                })
              }
            />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.menus.bookingPage')}</b>
              <span>{t('settings.menus.bookingPageHint')}</span>
            </span>
            <span className={`pill ${live ? 'pos' : 'neu'}`}>
              {t(live ? 'settings.menus.visible' : 'settings.menus.off')}
            </span>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.menus.google')}</b>
              <span>{t('settings.menus.googleHint')}</span>
            </span>
            <NotYet />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.menus.mail')}</b>
              <span>{t('settings.menus.mailHint')}</span>
            </span>
            <NotYet />
          </div>
          {menu.viewsMonth ? (
            <div className="linkrow">
              <span className="tx">
                <b>{t('settings.menus.viewed')}</b>
                <span>{t('settings.menus.viewedHint')}</span>
              </span>
              <b className="mono">{t('settings.menus.times', { count: menu.viewsMonth })}</b>
            </div>
          ) : null}
        </div>
      </div>
      <div className="pfoot">
        <a className="btn-secondary" href={`/book/${location.publicSlug}`} target="_blank" rel="noopener noreferrer">
          <Icon name="eye" /> {t('settings.menus.onPage')}
        </a>
        {readOnly ? null : (
          <button type="button" className="btn-danger" onClick={() => void remove()}>
            <Icon name="trash" /> {t('settings.menus.remove')}
          </button>
        )}
        <span className="mtd">
          {t('settings.menus.updated')} <Updated at={menu.updatedAt} />
        </span>
      </div>
    </div>
  );
}
