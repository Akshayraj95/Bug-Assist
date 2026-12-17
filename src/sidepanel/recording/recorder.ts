// Screen recording core: Chrome's tab/window/screen picker (chrome.desktopCapture) + MediaRecorder, with optional
// microphone narration and tab/system audio mixed into one track. `StreamRecorder` runs in the recorder
// window (so the side panel can close and stay out of the video).
import { pickMimeType } from './format';

export class RecorderError extends Error {
  constructor(
    message: string,
    public code: 'cancelled' | 'mic_denied' | 'unsupported' | 'failed',
  ) {
    super(message);
  }
}

export interface PickedSource {
  streamId: string;
  canAudio: boolean;
}

/** Shows Chrome's picker (must run in a visible extension page, i.e. the side panel). */
export function chooseSource(systemAudio: boolean): Promise<PickedSource> {
  if (!chrome.desktopCapture)
    return Promise.reject(new RecorderError('Recording is not supported in this browser.', 'unsupported'));
  const sources: `${chrome.desktopCapture.DesktopCaptureSourceType}`[] = ['tab', 'window', 'screen'];
  if (systemAudio) sources.push('audio');
  return new Promise((resolve, reject) => {
    chrome.desktopCapture.chooseDesktopMedia(sources, (streamId, options) => {
      if (!streamId) reject(new RecorderError('Recording was cancelled.', 'cancelled'));
      else resolve({ streamId, canAudio: !!options?.canRequestAudioTrack });
    });
  });
}

export async function getMicStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  } catch {
    throw new RecorderError('Microphone access is needed for narration.', 'mic_denied');
  }
}

/** True when the extension already has microphone permission (no prompt can be shown in the side panel). */
export async function micGranted(): Promise<boolean> {
  try {
    const st = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    return st.state === 'granted';
  } catch {
    return false;
  }
}

export interface StopResult {
  blob: Blob;
  mimeType: string;
  surface: string;
  hasAudio: boolean;
}

export interface StreamRecorderOptions {
  mic: boolean;
  systemAudio: boolean;
  onStop: (r: StopResult) => void;
  onError: (e: RecorderError) => void;
}

export class StreamRecorder {
  private rec: MediaRecorder | null = null;
  private streams: MediaStream[] = [];
  private audioCtx: AudioContext | null = null;
  private chunks: Blob[] = [];
  private mime = 'video/webm';
  surface = 'unknown';
  hasAudio = false;

  constructor(private opts: StreamRecorderOptions) {}

  /** Acquire the streams. Returns the captured surface ('browser' = a tab, 'window', 'monitor'). */
  async open(source: PickedSource): Promise<string> {
    if (typeof MediaRecorder === 'undefined')
      throw new RecorderError('Recording is not supported in this browser.', 'unsupported');
    const mic = this.opts.mic ? await getMicStream() : null;
    if (mic) this.streams.push(mic);
    try {
      const desktop = { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: source.streamId } };
      const screen = await navigator.mediaDevices.getUserMedia({
        video: { ...desktop, mandatory: { ...desktop.mandatory, maxFrameRate: 30 } },
        audio: this.opts.systemAudio && source.canAudio ? desktop : false,
      } as unknown as MediaStreamConstraints);
      this.streams.push(screen);
      const video = screen.getVideoTracks()[0]!;
      this.surface = (video.getSettings() as { displaySurface?: string }).displaySurface ?? 'unknown';
      // Chrome's own "Stop sharing" button ends the track.
      video.addEventListener('ended', () => this.stop());
      const audioTracks = this.mixAudio([screen, ...(mic ? [mic] : [])]);
      this.hasAudio = audioTracks.length > 0;
      const out = new MediaStream([video, ...audioTracks]);
      this.mime = pickMimeType((t) => MediaRecorder.isTypeSupported(t));
      this.rec = new MediaRecorder(out, { mimeType: this.mime, videoBitsPerSecond: 2_500_000 });
      this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
      this.rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: this.mime.split(';')[0] });
        this.cleanup();
        this.opts.onStop({ blob, mimeType: blob.type, surface: this.surface, hasAudio: this.hasAudio });
      };
      this.rec.onerror = () => {
        this.cleanup();
        this.opts.onError(new RecorderError('Recording stopped unexpectedly.', 'failed'));
      };
      return this.surface;
    } catch (e) {
      this.cleanup();
      throw e instanceof RecorderError
        ? e
        : new RecorderError(
            `Could not start recording: ${e instanceof Error ? e.message : String(e)}`,
            'failed',
          );
    }
  }

  begin(): void {
    if (this.rec?.state === 'inactive') this.rec.start(1000);
  }

  private mixAudio(streams: MediaStream[]): MediaStreamTrack[] {
    const tracks = streams.flatMap((s) => s.getAudioTracks());
    if (tracks.length <= 1) return tracks;
    this.audioCtx = new AudioContext();
    const dest = this.audioCtx.createMediaStreamDestination();
    for (const t of tracks) this.audioCtx.createMediaStreamSource(new MediaStream([t])).connect(dest);
    return dest.stream.getAudioTracks();
  }

  pause(): void {
    if (this.rec?.state === 'recording') this.rec.pause();
  }
  resume(): void {
    if (this.rec?.state === 'paused') this.rec.resume();
  }
  stop(): void {
    if (this.rec && this.rec.state !== 'inactive') this.rec.stop();
    else if (this.rec?.state === 'inactive' && this.streams.length) {
      // Opened but never begun: release the capture.
      this.cleanup();
      this.opts.onError(new RecorderError('Recording was cancelled.', 'cancelled'));
    }
  }
  get state(): RecordingState | 'inactive' {
    return this.rec?.state ?? 'inactive';
  }

  private cleanup(): void {
    this.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    this.streams = [];
    void this.audioCtx?.close();
    this.audioCtx = null;
  }
}
