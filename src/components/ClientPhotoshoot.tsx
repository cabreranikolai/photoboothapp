import { useEffect, useState, type ReactNode } from 'react';
import { Aperture, ArrowRight, Camera, CheckCircle2, Clock, LoaderCircle } from 'lucide-react';
import { Button } from './ui/button';
import { TemplateCard } from './TemplateCard';
import type { Template } from '../../shared/model';
import { SessionQR } from './DriveSharing';
export type ClientStep = 'welcome' | 'frames' | 'ready' | 'shooting' | 'saving' | 'complete';
interface Props {
  sessionId?: string;
  step: ClientStep;
  eventName: string;
  demo: boolean;
  initialized: boolean;
  busy: boolean;
  active: boolean;
  connected: boolean;
  templates: Template[];
  template: Template;
  preview: ReactNode;
  photos: string[];
  message: string;
  progress: string;
  onStep(step: ClientStep): void;
  onSelect(template: Template): void;
  onConnect(): void;
  onStart(): void;
  onCancel(): void;
  onNext(): void;
}
export function ClientPhotoshoot(p: Props) {
  const [remaining, setRemaining] = useState(30);
  const [sharingPending, setSharingPending] = useState(true);
  useEffect(() => {
    if (p.step !== 'complete' || sharingPending) return;
    const deadline = Date.now() + 30000;
    setRemaining(30);
    const timer = setInterval(
      () => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))),
      250,
    );
    return () => clearInterval(timer);
  }, [p.step, sharingPending]);
  useEffect(() => {
    if (p.step === 'complete' && !sharingPending && remaining === 0) p.onNext();
  }, [remaining, p.step, p.onNext, sharingPending]);
  return (
    <div className={`client-photoshoot client-step-${p.step}`}>
      <div className="client-event">
        <Aperture size={20} />
        <span>{p.eventName}</span>
        {p.demo && <span className="badge">DEMO MODE · TEST PHOTOS</span>}
      </div>
      {p.message && (
        <div className="capture-message" role="status">
          {p.message}
        </div>
      )}
      {p.step === 'welcome' ? (
        <div className="client-welcome">
          <div className="client-orbit">
            <Camera size={58} />
          </div>
          <span className="eyebrow">A LITTLE MOMENT. A LIFELONG MEMORY.</span>
          <h1>
            Your moment
            <br />
            starts here.
          </h1>
          <p>Pick your frame. Strike a pose. Make a memory.</p>
          <Button
            className="client-primary"
            disabled={!p.initialized}
            onClick={() => p.onStep('frames')}
          >
            {p.initialized ? 'Tap to start' : 'Preparing photobooth…'}
            <ArrowRight size={22} />
          </Button>
        </div>
      ) : p.step === 'frames' ? (
        <>
          <div className="client-title">
            <span className="eyebrow">01 / MAKE IT YOURS</span>
            <h1>Choose your frame</h1>
            <p>Find the perfect home for your photos.</p>
          </div>
          <div className="client-frame-grid">
            {p.templates.map((t) => (
              <TemplateCard key={t.id} template={t} open={() => p.onSelect(t)} />
            ))}
          </div>
          {!p.templates.length && (
            <p className="capture-message">
              No photo frames are available. Please ask the operator to add a frame.
            </p>
          )}
          <Button variant="ghost" onClick={p.onNext}>
            Back to welcome
          </Button>
        </>
      ) : p.step === 'complete' ? (
        <div className="client-complete">
          <div className="client-final-photo">{p.preview}</div>
          <div className="client-complete-copy">
            <CheckCircle2 size={38} />
            <span className="eyebrow">ALL YOURS TO REMEMBER</span>
            <h1>Your photo is saved.</h1>
            <p>One session. One framed memory.</p>
            {p.sessionId && (
              <SessionQR key={p.sessionId} sessionId={p.sessionId} onPending={setSharingPending} />
            )}
            <div className="client-cooldown">
              <Clock size={17} />
              <span>
                {sharingPending ? (
                  'Preparing download — you can continue below'
                ) : (
                  <>
                    Returning to welcome in <strong>{remaining}s</strong>
                  </>
                )}
              </span>
            </div>
            <Button className="client-primary" onClick={p.onNext}>
              Next customer
              <ArrowRight size={20} />
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="client-title">
            <span className="eyebrow">
              {p.step === 'ready'
                ? '02 / STRIKE A POSE'
                : p.step === 'saving'
                  ? '04 / FINISHING TOUCHES'
                  : '03 / MAKE A MEMORY'}
            </span>
            <h1>
              {p.step === 'ready'
                ? 'Ready for your close-up?'
                : p.step === 'saving'
                  ? 'Creating your framed photo…'
                  : p.progress}
            </h1>
            <p>
              {p.step === 'ready'
                ? `${p.template.name} · Look at the camera and get comfortable.`
                : p.step === 'saving'
                  ? 'Please wait while we save your image.'
                  : 'Follow the countdown. We’ll take care of the rest.'}
            </p>
          </div>
          <div className="client-camera">
            {p.preview}
            {p.step === 'saving' && (
              <div className="client-saving" role="status">
                <LoaderCircle size={42} className="client-spinner" />
                <span>Saving your image…</span>
              </div>
            )}
          </div>
          <div className="client-actions">
            {p.step === 'ready' ? (
              <>
                <Button variant="secondary" disabled={p.busy} onClick={() => p.onStep('frames')}>
                  Change frame
                </Button>
                {p.connected ? (
                  <Button className="client-primary" disabled={p.busy} onClick={p.onStart}>
                    Start photoshoot
                    <Camera size={21} />
                  </Button>
                ) : (
                  <Button className="client-primary" disabled={p.busy} onClick={p.onConnect}>
                    {p.busy ? 'Connecting camera…' : 'Retry camera connection'}
                  </Button>
                )}
              </>
            ) : p.step === 'shooting' ? (
              <>
                <Button variant="secondary" onClick={p.onCancel}>
                  {p.busy ? 'Cancel photoshoot' : 'Cancel session'}
                </Button>
                {!p.busy && (
                  <Button
                    className="client-primary"
                    onClick={p.connected ? p.onStart : p.onConnect}
                  >
                    {p.connected ? 'Resume photoshoot' : 'Reconnect camera'}
                  </Button>
                )}
              </>
            ) : null}
          </div>
          <div className="shot-strip client-shot-strip">
            {p.photos.map((src, i) => (
              <img key={i} src={src} alt={`Your photo ${i + 1}`} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
