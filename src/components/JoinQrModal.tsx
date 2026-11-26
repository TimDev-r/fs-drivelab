import QRCode from 'qrcode';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../app/appStore';

function buildDefaultJoinUrl(trackId: string): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  url.searchParams.set('track', trackId);
  url.searchParams.set('joined', '1');
  url.hash = '';
  return url.toString();
}

export function JoinQrModal({ onClose }: { onClose: () => void }) {
  const track = useApp((s) => s.track);
  const defaultUrl = useMemo(() => buildDefaultJoinUrl(track.id), [track.id]);
  const [customUrl, setCustomUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const shareUrl = customUrl ?? defaultUrl;
  const isLocalhost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !shareUrl) return;
    QRCode.toCanvas(canvas, shareUrl, {
      width: 232,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0d0f12', light: '#ffffff' },
    }).catch((e) => console.warn('QR render failed', e));
  }, [shareUrl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard permission unavailable */
    }
  };

  return (
    <div className="cond-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Join demo with QR code">
      <div className="card qr-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <div>
            <h2 style={{ margin: 0 }}>Scan to Join Demo</h2>
            <div className="small muted">Track: {track.name} ({track.discipline}) · No login required</div>
          </div>
          <button className="btn" onClick={onClose} aria-label="Close QR modal">
            ✕
          </button>
        </div>

        <div className="qr-frame">
          <canvas ref={canvasRef} className="qr-canvas" />
        </div>

        <p className="small muted" style={{ margin: '6px 0 10px' }}>
          Scan with any phone camera to drive on touch, tilt, or desktop. Every finished ride automatically uploads to the shared dataset.
        </p>

        {isLocalhost && (
          <div className="small warn-text" style={{ marginBottom: 8 }}>
            You are running on localhost—paste your LAN IP or shared app URL below so phones on the network can open it.
          </div>
        )}

        <div className="row">
          <input
            className="grow small"
            type="url"
            value={shareUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            aria-label="Share URL for QR code"
          />
          <button className="btn" onClick={copyLink}>
            {copied ? 'Copied!' : 'Copy link'}
          </button>
        </div>

        <div className="row between" style={{ marginTop: 12 }}>
          {customUrl !== null ? (
            <button className="link small" onClick={() => setCustomUrl(null)}>
              Reset URL
            </button>
          ) : (
            <span />
          )}
          <button className="btn primary" onClick={onClose}>
            Start driving
          </button>
        </div>
      </div>
    </div>
  );
}
