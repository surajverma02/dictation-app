import {
  SttError,
  type SpeechToTextProvider,
  type SttInput,
  type SttOutput,
} from '../interfaces';
import { buildWhisperPrompt } from './groq-whisper';

const OPENAI_TRANSCRIPTION_URL = 'https://api.openai.com/v1/audio/transcriptions';

function normalizeMimeAndExt(mimeType: string): { cleanMime: string; fileName: string } {
  const base = mimeType.split(';')[0].trim().toLowerCase();
  if (base.includes('ogg')) return { cleanMime: 'audio/ogg', fileName: 'clip.ogg' };
  if (base.includes('wav')) return { cleanMime: 'audio/wav', fileName: 'clip.wav' };
  if (base.includes('mp4') || base.includes('m4a')) {
    return { cleanMime: 'audio/mp4', fileName: 'clip.m4a' };
  }
  if (base.includes('mpeg') || base.includes('mp3')) {
    return { cleanMime: 'audio/mpeg', fileName: 'clip.mp3' };
  }
  return { cleanMime: 'audio/webm', fileName: 'clip.webm' };
}

export class OpenAiSttProvider implements SpeechToTextProvider {
  readonly name = 'openai';
  readonly model: string;
  private readonly apiKey: string;

  constructor(options: { apiKey: string; model?: string }) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model?.trim() || 'gpt-4o-mini-transcribe';
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async transcribe(input: SttInput): Promise<SttOutput> {
    if (!this.isConfigured()) {
      throw new SttError('OpenAI API key is not configured.', {
        code: 'STT_NOT_CONFIGURED',
        retryable: false,
        httpStatus: 503,
      });
    }

    const { cleanMime, fileName } = normalizeMimeAndExt(input.mimeType);
    const copy = new Uint8Array(input.audioBytes.byteLength);
    copy.set(input.audioBytes);

    const form = new FormData();
    form.append('file', new Blob([copy], { type: cleanMime }), fileName);
    form.append('model', this.model);
    if (input.language === 'en' || input.language === 'hi') {
      form.append('language', input.language);
    }
    const prompt = buildWhisperPrompt(input);
    if (prompt) form.append('prompt', prompt);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), input.timeoutMs);

    try {
      const response = await fetch(OPENAI_TRANSCRIPTION_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: form,
        signal: controller.signal,
      });

      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        const msg =
          response.status === 401 || response.status === 403
            ? `OpenAI authentication failed (HTTP ${response.status}). Check your OpenAI API key.`
            : `OpenAI STT returned HTTP ${response.status}.`;
        throw new SttError(msg, {
          code: 'STT_FAILED',
          retryable,
          httpStatus: response.status === 429 ? 429 : 502,
        });
      }

      const data = (await response.json()) as { text?: unknown };
      if (typeof data.text !== 'string') {
        throw new SttError('OpenAI STT returned an unexpected response.', {
          code: 'STT_FAILED',
          retryable: true,
          httpStatus: 502,
        });
      }

      return { transcript: data.text.trim(), provider: this.name, model: this.model };
    } catch (err) {
      if (err instanceof SttError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new SttError(`OpenAI STT timed out after ${input.timeoutMs} ms.`, {
          code: 'STT_TIMEOUT',
          retryable: true,
          httpStatus: 504,
        });
      }
      throw new SttError('Could not reach OpenAI STT.', {
        code: 'STT_FAILED',
        retryable: true,
        httpStatus: 502,
      });
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
