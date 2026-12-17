// "Start over": discards the screenshot, recording, note and draft for this tab (they otherwise persist until the
// browser closes so nothing is lost when the panel closes — FR-19).
import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import { useStore } from '../store';
import { Icon } from './Icon';

export function DiscardButton() {
  const { resetSession } = useStore();
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className="btn btn-ghost btn-sm" aria-label="Start over (discard this bug)">
        <Icon name="trash" />
        <span className="hidden min-[400px]:inline">Start over</span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content className="fixed left-1/2 top-20 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 rounded-xl border border-line bg-surface p-5 shadow-pop">
          <Dialog.Title className="mb-1 text-base font-semibold">Discard this bug?</Dialog.Title>
          <Dialog.Description className="mb-4 text-sm text-fg-muted">
            The screenshot, recording, note and draft for this tab will be deleted. This can&apos;t be undone.
          </Dialog.Description>
          <div className="flex justify-end gap-2">
            <Dialog.Close className="btn btn-secondary">Keep</Dialog.Close>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                void resetSession();
                setOpen(false);
              }}
            >
              <Icon name="trash" /> Discard
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
