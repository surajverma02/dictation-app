export type RecordingState =
  | 'idle'
  | 'recording'
  | 'saving'
  | 'saved'
  | 'error';

export interface SavedRecording {
  id: string;
  fileName: string;
  filePath: string;
  mimeType: string;
  sizeBytes: number;
  durationMs: number;
  createdAtMs: number;
  /** Time from hotkey press to MediaRecorder emitting start (ms). */
  startLatencyMs?: number;
  /** Time from hotkey release to file written on disk (ms). */
  saveLatencyMs?: number;
}

export interface SaveRecordingPayload {
  /** Raw encoded audio bytes (e.g. audio/webm;codecs=opus). */
  bytes: Uint8Array;
  mimeType: string;
  durationMs: number;
  startLatencyMs?: number;
  stopToDataMs?: number;
}

export interface SaveRecordingResult {
  recording: SavedRecording;
  diskWriteMs: number;
}

/** Minimum hold length before saving a clip (filters accidental taps). */
export const MIN_RECORDING_DURATION_MS = 250;

/** Max recording duration in V1 (2 minutes keeps uploads & API cost bounded). */
export const MAX_RECORDING_DURATION_MS = 120_000;

/** Max raw audio payload size accepted by AudioStore (10 MB). */
export const MAX_RECORDING_BYTES = 10 * 1024 * 1024;
