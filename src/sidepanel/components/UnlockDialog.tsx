import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import { useStore } from '../store';
import { errorMessage, send } from '../bridge';
import { Icon } from './Icon';

export default function UnlockDialog({ onUnlocked }: { onUnlocked: () => void }) {
  const { unlockOpen, setUnlockOpen } = useStore();
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const s = await send('UNLOCK_SECRETS', { passphrase: pass });
      useStore.setState({ secrets: s });
      setPass('');
      setUnlockOpen(false);
      onUnlocked();
    } catch (e2) {
      setErr(errorMessage(e2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open={unlockOpen} onOpenChange={setUnlockOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content className="fixed left-1/2 top-20 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 rounded-xl border border-line bg-surface p-5 shadow-pop">
          <div className="mb-3 flex items-center gap-2.5">
            <span
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-soft text-primary"
              aria-hidden
            >
              <Icon name="lock" />
            </span>
            <Dialog.Title className="text-base font-semibold">Unlock your API keys</Dialog.Title>
          </div>
          <Dialog.Description className="mb-4 text-sm text-fg-muted">
            Your keys are encrypted on this device. Enter the passphrase you chose in Settings.
          </Dialog.Description>
          <form onSubmit={submit} className="space-y-3">
            <div>
              <label className="label" htmlFor="unlock-pass">
                Passphrase
              </label>
              {/* WCAG 3.3.8: paste and password managers allowed. */}
              <input
                id="unlock-pass"
                type="password"
                autoComplete="current-password"
                autoFocus
                className="input"
                value={pass}
                aria-invalid={!!err}
                aria-describedby={err ? 'unlock-err' : undefined}
                onChange={(e) => setPass(e.target.value)}
              />
              {err && (
                <p className="err mt-1" id="unlock-err" role="alert">
                  <Icon name="error" className="mt-px h-3.5 w-3.5" />
                  {err}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Dialog.Close className="btn btn-secondary">Cancel</Dialog.Close>
              <button type="submit" className="btn btn-primary" disabled={!pass || busy}>
                {busy ? 'Unlocking…' : 'Unlock'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
