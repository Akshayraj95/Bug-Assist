// FR-14: progress + cancel while the LLM drafts.
import { Spinner } from '../components/Icon';

const LABELS: Record<string, string> = {
  preparing: 'Preparing screenshot and context…',
  calling: 'The AI is drafting your bug…',
  validating: 'Checking the draft…',
  repairing: 'Fixing the draft format (one automatic retry)…',
};
const ORDER = ['preparing', 'calling', 'validating'];

export default function DraftProgress({
  stage,
  provider,
  onCancel,
}: {
  stage: string;
  provider: string;
  onCancel: () => void;
}) {
  const idx = Math.max(0, ORDER.indexOf(stage === 'repairing' ? 'validating' : stage));
  return (
    <div role="status" aria-live="polite" className="card space-y-3 border-info-line bg-info-soft">
      <div className="flex items-center gap-3">
        <Spinner className="h-5 w-5 text-info" />
        <div className="flex-1">
          <p className="text-sm font-semibold text-info">{LABELS[stage] ?? 'Working…'}</p>
          <p className="hint">Using {provider}. This usually takes under 15 seconds.</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-info-line/30" aria-hidden>
        <div
          className="h-full rounded-full bg-info transition-all duration-500"
          style={{ width: `${((idx + 1) / ORDER.length) * 100}%` }}
        />
      </div>
    </div>
  );
}
