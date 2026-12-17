import { voucherTokenFromInput } from '@guestit/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** Why the camera cannot be used: no camera, permission refused, or another failure. */
export type CameraProblem = 'noCamera' | 'denied' | 'failed';

/** How often a frame is read: often enough to feel instant, light enough for an iPad. */
const FRAME_MS = 200;
/** Frames are scaled down to this width before decoding; a voucher QR is large. */
const MAX_WIDTH = 640;

function problemOf(error: unknown): CameraProblem {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'noCamera';
  return 'failed';
}

/**
 * The camera view of *Inwisselen* (FEAT-025 § 3.4; register DR-171 f): the back
 * camera, a frame every 200 ms decoded with jsQR — loaded only when the camera
 * opens, so the main bundle does not carry it. The voucher QR holds the page
 * URL `…/bon/<token>`; on a hit the camera stops and the token is handed on.
 * Another QR is ignored with a note. The tracks are always stopped: on a hit,
 * on close and when the view unmounts.
 */
export function QrScanner({
  onToken,
  onProblem,
  onClose,
}: {
  onToken: (token: string) => void;
  onProblem: (problem: CameraProblem) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(false);
  const [foreign, setForeign] = useState(false);
  // The latest callbacks, so the camera effect runs once.
  const handlers = useRef({ onToken, onProblem });
  useEffect(() => {
    handlers.current = { onToken, onProblem };
  });

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      stopped = true;
      if (timer !== undefined) clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };
    const fail = (error: unknown) => {
      if (stopped) return;
      stop();
      handlers.current.onProblem(problemOf(error));
    };

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      handlers.current.onProblem('noCamera');
      return stop;
    }
    const decoder = import('jsqr').then((module) => module.default);
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(async (media) => {
        if (stopped) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        const element = video.current;
        if (!element) throw new Error('no video element');
        element.srcObject = media;
        // iPad Safari plays inline and muted only; a refused play() is retried by autoplay.
        void Promise.resolve(element.play?.()).catch(() => undefined);
        setActive(true);
        const jsQR = await decoder;
        if (stopped) return;
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('no canvas');
        timer = setInterval(() => {
          if (stopped || element.readyState < 2 || !element.videoWidth) return;
          const scale = Math.min(1, MAX_WIDTH / element.videoWidth);
          canvas.width = Math.round(element.videoWidth * scale);
          canvas.height = Math.round(element.videoHeight * scale);
          context.drawImage(element, 0, 0, canvas.width, canvas.height);
          const frame = context.getImageData(0, 0, canvas.width, canvas.height);
          const hit = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: 'dontInvert' });
          if (!hit) return;
          const token = voucherTokenFromInput(hit.data);
          if (!token) {
            setForeign(true);
            return;
          }
          stop();
          handlers.current.onToken(token);
        }, FRAME_MS);
      })
      .catch(fail);
    return stop;
  }, []);

  return (
    <div className="field" data-testid="gc-scanner">
      <video
        ref={video}
        aria-label={t('gc.redeem.cameraView')}
        playsInline
        muted
        autoPlay
        style={{ width: '100%', maxHeight: 320, objectFit: 'cover', borderRadius: 12, background: '#000' }}
      />
      <p className="hint" role="status">
        {foreign ? t('gc.redeem.notVoucherQr') : active ? t('gc.redeem.cameraActive') : t('gc.redeem.cameraStarting')}
      </p>
      <button type="button" className="btn-secondary" onClick={onClose}>
        {t('gc.redeem.cameraStop')}
      </button>
    </div>
  );
}
