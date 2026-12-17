// One-time microphone grant. Chrome cannot show a permission prompt inside the side panel, but a grant
// made here (same extension origin) applies to the panel too.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../sidepanel/index.css';
import { Icon } from '../sidepanel/components/Icon';

function MicPermission() {
  const [state, setState] = useState<'idle' | 'granted' | 'denied'>('idle');
  async function ask() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      setState('granted');
    } catch {
      setState('denied');
    }
  }
  return (
    <main className="mx-auto mt-16 max-w-md px-4">
      <div className="card space-y-4 p-6">
        <div className="flex items-center gap-3">
          <span
            className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand text-on-brand"
            aria-hidden
          >
            <Icon name="mic" />
          </span>
          <h1 className="text-lg font-semibold">Allow microphone for narration</h1>
        </div>
        <p className="text-fg-muted">
          R.Bug Assist records your voice only while you are recording a bug, and only when narration is on.
          Click the button, then choose <strong>Allow</strong> in Chrome&apos;s prompt.
        </p>
        <div role="status" aria-live="polite">
          {state === 'granted' && (
            <p className="banner banner-success">
              <Icon name="check" /> Microphone allowed. You can close this tab and start recording in the side
              panel.
            </p>
          )}
          {state === 'denied' && (
            <p className="banner banner-danger">
              <Icon name="alert" /> Access was blocked. Click the icon at the left of the address bar, set
              Microphone to Allow, then try again.
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <button className="btn btn-primary" onClick={() => void ask()}>
            <Icon name="mic" /> Allow microphone
          </button>
          {state === 'granted' && (
            <button className="btn btn-secondary" onClick={() => window.close()}>
              Close tab
            </button>
          )}
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MicPermission />
  </React.StrictMode>,
);
