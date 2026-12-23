import {
  MAX_RECORDING_DURATION_MS,
  MIN_RECORDING_DURATION_MS,
  type SaveRecordingPayload,
} from '@dictation/shared';

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
];

const SPEECH_BITRATE_BPS = 48_000;

export function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') {
    return 'audio/webm';
  }
  for (const mime of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return 'audio/webm';
}

export interface RecordedClipResult {
  skippedReason?: string;
  payload?: SaveRecordingPayload;
}

/**
 * Wraps the browser MediaRecorder API and keeps the mic stream warm so
 * starting a recording on hotkey down avoids the 200-600 ms hardware wakeup lag.
 */
export class AudioRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private mimeType = pickSupportedMimeType();
  private startedAtMs = 0;
  private startLatencyMs: number | undefined;
  private maxTimer: number | null = null;
  private currentDeviceId = '';
  private onAutoStop?: (result: RecordedClipResult) => void;

  isMicReady(): boolean {
    if (!this.stream) return false;
    return this.stream.getAudioTracks().some((t) => t.readyState === 'live');
  }

  getMicLabel(): string | null {
    const track = this.stream?.getAudioTracks().find((t) => t.readyState === 'live');
    return track?.label || null;
  }

  async ensureMic(deviceId = ''): Promise<string> {
    if (this.isMicReady() && this.currentDeviceId === deviceId) {
      return this.getMicLabel() ?? 'Default microphone';
    }
    this.releaseMic();
    this.currentDeviceId = deviceId;

    const audioConstraints: MediaTrackConstraints = {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };
    if (deviceId) {
      audioConstraints.deviceId = { exact: deviceId };
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
    } catch (err) {
      // If a saved device was unplugged, fall back cleanly to the default mic.
      if (deviceId && err instanceof DOMException && err.name === 'OverconstrainedError') {
        this.currentDeviceId = '';
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } else {
        throw err;
      }
    }

    return this.getMicLabel() ?? 'Default microphone';
  }

  releaseMic(): void {
    if (this.maxTimer !== null) {
      window.clearTimeout(this.maxTimer);
      this.maxTimer = null;
    }
    if (this.recorder && this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop();
      } catch {
        // Ignore teardown errors.
      }
    }
    this.recorder = null;
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
  }

  async start(
    deviceId = '',
    onAutoStop?: (result: RecordedClipResult) => void
  ): Promise<number> {
    if (this.recorder && this.recorder.state === 'recording') {
      return this.startLatencyMs ?? 0;
    }

    const requestStartMs = performance.now();
    await this.ensureMic(deviceId);
    if (!this.stream) {
      throw new Error('Microphone stream unavailable.');
    }

    this.mimeType = pickSupportedMimeType();
    this.chunks = [];
    this.onAutoStop = onAutoStop;

    const options: MediaRecorderOptions = {
      audioBitsPerSecond: SPEECH_BITRATE_BPS,
    };
    if (MediaRecorder.isTypeSupported(this.mimeType)) {
      options.mimeType = this.mimeType;
    }

    const recorder = new MediaRecorder(this.stream, options);
    this.recorder = recorder;
    this.mimeType = recorder.mimeType || this.mimeType;

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        this.chunks.push(event.data);
      }
    };

    recorder.start();
    this.startedAtMs = performance.now();
    this.startLatencyMs = Math.max(0, Math.round(this.startedAtMs - requestStartMs));

    this.maxTimer = window.setTimeout(() => {
      if (this.recorder === recorder && recorder.state === 'recording') {
        void this.stop().then((result) => {
          this.onAutoStop?.(result);
        });
      }
    }, MAX_RECORDING_DURATION_MS);

    return this.startLatencyMs;
  }

  async stop(): Promise<RecordedClipResult> {
    if (this.maxTimer !== null) {
      window.clearTimeout(this.maxTimer);
      this.maxTimer = null;
    }

    const recorder = this.recorder;
    if (!recorder || recorder.state === 'inactive') {
      this.recorder = null;
      return { skippedReason: 'No active recording.' };
    }

    const stopRequestedMs = performance.now();
    const durationMs = Math.max(0, Math.round(stopRequestedMs - this.startedAtMs));
    const startLatencyMs = this.startLatencyMs;
    const activeMime = recorder.mimeType || this.mimeType;

    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        reject(new Error('Timed out waiting for recorder data.'));
      }, 4000);

      recorder.addEventListener(
        'stop',
        () => {
          window.clearTimeout(timeout);
          resolve();
        },
        { once: true }
      );
      recorder.addEventListener(
        'error',
        (event) => {
          window.clearTimeout(timeout);
          const err = (event as Event & { error?: Error }).error;
          reject(err ?? new Error('MediaRecorder error while stopping.'));
        },
        { once: true }
      );

      recorder.stop();
    });

    this.recorder = null;

    if (durationMs < MIN_RECORDING_DURATION_MS) {
      this.chunks = [];
      return {
        skippedReason: `Clip too short (${durationMs} ms). Hold for at least ${MIN_RECORDING_DURATION_MS} ms.`,
      };
    }

    const blob = new Blob(this.chunks, { type: activeMime });
    this.chunks = [];

    if (blob.size === 0) {
      return { skippedReason: 'Captured audio was empty (0 bytes).' };
    }

    const arrayBuffer = await blob.arrayBuffer();
    const stopToDataMs = Math.max(0, Math.round(performance.now() - stopRequestedMs));

    return {
      payload: {
        bytes: new Uint8Array(arrayBuffer),
        mimeType: activeMime,
        durationMs,
        startLatencyMs,
        stopToDataMs,
      },
    };
  }
}
