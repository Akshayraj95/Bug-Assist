// SEC-8 local metrics + NFR-8 debug log (view & export).
import { useEffect, useState } from 'react';
import { send } from '../../bridge';
import type { MetricEvent } from '@/shared/types';

export function summarize(m: MetricEvent[]) {
  if (!m.length) return null;
  const d = m.map((x) => x.durationMs).sort((a, b) => a - b);
  const median = d[Math.floor(d.length / 2)]!;
  const ai = m.filter((x) => x.aiUsed);
  const noEdit = ai.filter((x) => x.editedFields === 0).length;
  return {
    count: m.length,
    medianSec: Math.round(median / 1000),
    aiCount: ai.length,
    noEditPct: ai.length ? Math.round((noEdit / ai.length) * 100) : 0,
  };
}

export default function Diagnostics() {
  const [metrics, setMetrics] = useState<MetricEvent[]>([]);
  const [log, setLog] = useState<string[]>([]);
  useEffect(() => {
    void send('METRICS_GET', {}).then(setMetrics);
    void send('DEBUG_LOG_GET', {}).then(setLog);
  }, []);
  const s = summarize(metrics);

  function exportLog() {
    const url = URL.createObjectURL(new Blob([log.join('\n')], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `bug-assist-debug-${new Date().toISOString().slice(0, 10)}.log`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-3">
      <section className="card">
        <h2 className="section-title mb-2">Your metrics (stored only on this device)</h2>
        {s ? (
          <dl className="grid grid-cols-2 gap-1 text-xs">
            <dt>Bugs filed</dt>
            <dd className="font-semibold">{s.count}</dd>
            <dt>Median panel-open → created</dt>
            <dd className="font-semibold">{s.medianSec} s</dd>
            <dt>AI drafts submitted unedited</dt>
            <dd className="font-semibold">
              {s.noEditPct}% of {s.aiCount}
            </dd>
          </dl>
        ) : (
          <p className="hint">No bugs filed yet.</p>
        )}
      </section>
      <section className="space-y-1">
        <div className="flex items-center justify-between">
          <h2 className="section-title">Debug log</h2>
          <button className="btn btn-secondary btn-sm" onClick={exportLog} disabled={!log.length}>
            Export
          </button>
        </div>
        <pre className="max-h-72 overflow-auto rounded-lg border border-line bg-surface-2 p-3 font-mono text-[11px] leading-snug">
          {log.slice(-100).join('\n') || 'Empty'}
        </pre>
        <p className="hint">Metadata only — no prompts, screenshots or keys are logged.</p>
      </section>
    </div>
  );
}
