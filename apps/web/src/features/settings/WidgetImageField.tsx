import { forwardRef, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type UploadProblem, type useWidgetAssets } from './useWidgetAssets';

/**
 * One widget image (FEAT-021 part (b), AC-4): upload, replace or remove. The
 * file follows the attachment rules (JPEG, PNG or WebP, at most 10 MB); a
 * refused file says why. A new image is checked for viruses first and shows
 * in the preview once it is clean.
 */
export const WidgetImageField = forwardRef<
  HTMLDivElement,
  {
    label: string;
    value: string | null;
    onChange: (id: string | null) => void;
    disabled?: boolean;
    assets: ReturnType<typeof useWidgetAssets>;
  }
>(function WidgetImageField({ label, value, onChange, disabled = false, assets }, ref) {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<UploadProblem | null>(null);
  const asset = value ? assets.byId.get(value) : undefined;
  const src = assets.url(value);
  const state = !value
    ? null
    : !asset
      ? null
      : asset.scanStatus === 'quarantined'
        ? 'checking'
        : asset.scanStatus === 'clean'
          ? null
          : 'refused';

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    const result = await assets.upload(file);
    setBusy(false);
    if (input.current) input.current.value = '';
    if ('problem' in result) setProblem(result.problem);
    else onChange(result.asset.id);
  };

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={`wde-image${problem ? ' field-invalid' : ''}`}
      role="group"
      aria-labelledby={`${id}-label`}
    >
      <span id={`${id}-label`} className="lbl">
        {label}
      </span>
      <span className="wde-image-row">
        <span className="wde-image-thumb" data-empty={src ? undefined : true}>
          {src ? <img src={src} alt="" /> : null}
        </span>
        <span className="wde-image-actions">
          <input
            ref={input}
            id={`${id}-file`}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="wde-file"
            aria-label={value ? t('settings.widgetEditor.image.replace') : t('settings.widgetEditor.image.upload')}
            aria-describedby={problem ? `${id}-error` : `${id}-hint`}
            disabled={disabled || busy}
            onChange={(e) => void choose(e.target.files?.[0])}
          />
          <button
            type="button"
            className="btn-secondary"
            disabled={disabled || busy}
            onClick={() => input.current?.click()}
          >
            {busy
              ? t('settings.widgetEditor.image.uploading')
              : value
                ? t('settings.widgetEditor.image.replace')
                : t('settings.widgetEditor.image.upload')}
          </button>
          {value ? (
            <button type="button" className="btn-quiet" disabled={disabled || busy} onClick={() => onChange(null)}>
              {t('settings.widgetEditor.image.remove')}
            </button>
          ) : null}
        </span>
      </span>
      {state ? (
        <p className={state === 'refused' ? 'field-error' : 'sub'} role="status">
          {t(`settings.widgetEditor.image.${state}`)}
        </p>
      ) : null}
      {problem ? (
        <p id={`${id}-error`} className="field-error" role="alert">
          {t(`settings.widgetEditor.image.problem.${problem}`)}
        </p>
      ) : (
        <p id={`${id}-hint`} className="sub">
          {t('settings.widgetEditor.image.rules')}
        </p>
      )}
    </div>
  );
});
