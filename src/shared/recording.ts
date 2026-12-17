// Shared contract for screen recording. The MediaRecorder runs in a small "recorder" window (an extension page that
// shows Chrome's picker and owns the stream), so the side panel can close and stay out of window/screen videos.
import type { RecordingMeta } from './types';

export const RECORDER_PATH = 'src/recorder/recorder.html';
export const REC_STATE_KEY = 'recState';

export interface RecOptions {
  mic: boolean;
  systemAudio: boolean;
  tabId: number;
  /** Close the side panel while recording a window/screen so it isn't in the video. */
  hidePanel: boolean;
}

export interface RecState {
  status: 'starting' | 'recording' | 'paused' | 'saving';
  tabId: number;
  windowId?: number;
  /** Browser window of the reported tab — its bug in progress receives the recording. */
  targetWindowId?: number;
  startedAt: number;
  pausedTotal: number;
  pausedAt: number | null;
  surface: string;
  hidePanel: boolean;
  /** Paused automatically because the panel was reopened (it would otherwise appear in the video). */
  autoPaused?: boolean;
}

/** Service worker → recorder window. */
export type RecorderCommand =
  | { target: 'recorder'; type: 'REC_PAUSE' }
  | { target: 'recorder'; type: 'REC_RESUME'; delayMs?: number }
  /** `panelOpened`: the side panel is already open (stopped from it or via the shortcut), so don't ask again. */
  | { target: 'recorder'; type: 'REC_STOP'; panelOpened?: boolean };

/** Recorder window → service worker. */
export type RecEvent =
  | { type: 'REC_EVENT'; event: 'started'; startedAt: number; surface: string }
  | { type: 'REC_EVENT'; event: 'paused' | 'resumed'; at: number }
  | { type: 'REC_EVENT'; event: 'saving' }
  | { type: 'REC_EVENT'; event: 'saved'; tabId: number; meta: RecordingMeta }
  | { type: 'REC_EVENT'; event: 'error'; message: string; code: string };

export function recorderUrl(o: RecOptions): string {
  const q = new URLSearchParams({
    tabId: String(o.tabId),
    mic: o.mic ? '1' : '0',
    audio: o.systemAudio ? '1' : '0',
    hide: o.hidePanel ? '1' : '0',
  });
  return `${RECORDER_PATH}?${q}`;
}

export function parseRecorderUrl(search: string): RecOptions {
  const q = new URLSearchParams(search);
  return {
    tabId: Number(q.get('tabId')),
    mic: q.get('mic') === '1',
    systemAudio: q.get('audio') === '1',
    hidePanel: q.get('hide') === '1',
  };
}

/** Pure: apply a pause/resume to the timing fields. */
export function applyPause(s: RecState, event: 'paused' | 'resumed', at: number, auto = false): RecState {
  if (event === 'paused')
    return s.status === 'paused' ? s : { ...s, status: 'paused', pausedAt: at, autoPaused: auto };
  if (s.status !== 'paused') return s;
  return {
    ...s,
    status: 'recording',
    pausedTotal: s.pausedTotal + (at - (s.pausedAt ?? at)),
    pausedAt: null,
    autoPaused: false,
  };
}
