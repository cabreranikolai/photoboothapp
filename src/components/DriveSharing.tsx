import { useEffect, useState } from 'react';
import type { DriveShare, DriveStatus } from '../../shared/drive';
import { Button } from './ui/button';

export function DriveSettings() {
  const [status, setStatus] = useState<DriveStatus>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    void window.studio
      ?.driveStatus()
      .then(setStatus)
      .catch(() => {});
  }, []);
  const run = async (action: () => Promise<DriveStatus>) => {
    setBusy(true);
    setMessage('');
    try {
      setStatus(await action());
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="drive-settings">
      <div className="section-heading">Google Drive & QR downloads</div>
      <p className="hint">
        {status?.connected
          ? `Connected: ${status.email}`
          : status?.configured
            ? 'Credentials ready. Connect your Google account.'
            : 'Import your Google Desktop OAuth JSON to get started.'}
      </p>
      <p className="hint">
        Completed framed images upload automatically when connected. Anyone with an image’s QR link
        can view and download that image.
      </p>
      <div className="session-buttons">
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => void run(() => window.studio!.importDriveCredentials())}
        >
          Import Google JSON
        </Button>
        <Button
          disabled={busy || !status?.configured}
          onClick={() => void run(() => window.studio!.connectDrive())}
        >
          {busy
            ? 'Please wait…'
            : status?.connected
              ? 'Reconnect Google Drive'
              : 'Connect Google Drive'}
        </Button>
        {status?.connected && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => void run(() => window.studio!.disconnectDrive())}
          >
            Disconnect Google Drive
          </Button>
        )}
      </div>
      {busy && <p className="hint">Complete any Google sign-in prompt in your browser.</p>}
      {message && (
        <p role="status" className="hint">
          {message}
        </p>
      )}
    </section>
  );
}

export function SessionQR({
  sessionId,
  onPending,
}: {
  sessionId: string;
  onPending?: (pending: boolean) => void;
}) {
  const [share, setShare] = useState<DriveShare>();
  const [error, setError] = useState('');
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await window.studio!.sessionShare(sessionId);
        if (!stopped) {
          setShare(next);
          onPending?.(next.status === 'queued' || next.status === 'uploading');
        }
      } catch {
        if (!stopped) {
          setError('Cannot read download status. Ask the operator for help.');
          onPending?.(false);
        }
      }
      if (!stopped) timer = setTimeout(poll, 1500);
    };
    setShare(undefined);
    setError('');
    onPending?.(true);
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [sessionId, onPending]);
  return (
    <div className="session-qr" aria-live="polite">
      {share?.status === 'ready' && share.qr ? (
        <>
          <h2>Scan to download your photo</h2>
          <img
            className="download-qr"
            src={share.qr}
            alt="QR code to view and download this session’s framed photo"
          />
          <p>Open your phone camera, scan, then download from Google Drive.</p>
        </>
      ) : share?.status === 'disabled' ? (
        <>
          <h2>Photo saved on this booth</h2>
          <p>QR downloads are not connected. Ask the operator for your copy.</p>
        </>
      ) : share?.status === 'failed' ? (
        <>
          <h2>Your photo is saved</h2>
          <p>Download link delayed. Ask the operator to retrieve your QR from session history.</p>
          <p className="hint">{share.error}</p>
        </>
      ) : (
        <>
          <h2>Preparing your download…</h2>
          <p>Your photo is saved. Please wait while it uploads.</p>
        </>
      )}
      {(share?.status === 'disabled' || share?.status === 'failed') && (
        <Button
          variant="secondary"
          onClick={() => {
            setError('');
            void window.studio!.retryShare(sessionId).catch((e) => setError(String(e)));
          }}
        >
          Retry QR download
        </Button>
      )}
      {error && <p role="status">{error}</p>}
      <small>Session {sessionId.slice(0, 8)}</small>
    </div>
  );
}
