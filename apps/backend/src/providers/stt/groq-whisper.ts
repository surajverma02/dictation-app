import {
  SttError,
  type SpeechToTextProvider,
  type SttInput,
  type SttOutput,
} from '../interfaces';

const GROQ_TRANSCRIPTION_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MAX_PROMPT_CHARS = 700;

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

/**
 * Builds a concise Whisper prompt hint (NOT a chat instruction).
 * Whisper uses this text to bias spelling toward dictionary terms and script style.
 */
export function buildWhisperPrompt(input: SttInput): string | undefined {
  const parts: string[] = [];

  if (input.language === 'hinglish') {
    if (input.hinglishScript === 'roman') {
      parts.push('Hinglish written in Roman script, jaise: kal meeting hai, please check karo.');
    } else {
      parts.push('Hinglish with Hindi words in Devanagari script, जैसे: कल meeting है, please check करो.');
    }
  }

  const terms = input.personalDictionary
    .map((term) => term.trim())
    .filter((term) => term.length > 0)
    .slice(0, 40);

  if (terms.length > 0) {
    parts.push(`Vocabulary: ${terms.join(', ')}.`);
  }

  if (parts.length === 0) return undefined;
  return parts.join(' ').slice(0, MAX_PROMPT_CHARS);
}

export class GroqWhisperProvider implements SpeechToTextProvider {
  readonly name = 'groq';
  readonly model: string;
  private readonly apiKey: string;

  constructor(options: { apiKey: string; model?: string }) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model?.trim() || 'whisper-large-v3-turbo';
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async transcribe(input: SttInput): Promise<SttOutput> {
    if (!this.isConfigured()) {
      throw new SttError('GROQ_API_KEY is not configured on the backend.', {
        code: 'STT_NOT_CONFIGURED',
        retryable: false,
        httpStatus: 503,
      });
    }

    const { cleanMime, fileName } = normalizeMimeAndExt(input.mimeType);
    const bytesCopy = new Uint8Array(input.audioBytes.byteLength);
    bytesCopy.set(input.audioBytes);

    const form = new FormData();
    form.append('file', new Blob([bytesCopy], { type: cleanMime }), fileName);
    form.append('model', this.model);
    form.append('response_format', 'json');
    form.append('temperature', '0');

    // Only pass explicit ISO language code for English/Hindi.
    // Omit for 'auto' and 'hinglish' so Whisper handles detection/code-switching.
    if (input.language === 'en' || input.language === 'hi') {
      form.append('language', input.language);
    }

    const prompt = buildWhisperPrompt(input);
    if (prompt) {
      form.append('prompt', prompt);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), input.timeoutMs);

    try {
      const response = await fetch(GROQ_TRANSCRIPTION_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: form,
        signal: controller.signal,
      });

      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        let detail = `HTTP ${response.status}`;
        if (response.status === 401 || response.status === 403) {
          detail = `Authentication failed (HTTP ${response.status}). Check GROQ_API_KEY on the backend.`;
        } else if (response.status === 400) {
          detail = 'Speech-to-text rejected the audio format or request (HTTP 400).';
        } else if (response.status === 429) {
          detail = 'Speech-to-text rate limit reached (HTTP 429).';
        } else if (response.status >= 500) {
          detail = `Speech-to-text provider error (HTTP ${response.status}).`;
        }
        throw new SttError(detail, {
          code: 'STT_FAILED',
          retryable,
          httpStatus: response.status === 429 ? 429 : 502,
        });
      }

      const data = (await response.json()) as { text?: unknown };
      if (typeof data.text !== 'string') {
        throw new SttError('Speech-to-text returned an unexpected response shape.', {
          code: 'STT_FAILED',
          retryable: true,
          httpStatus: 502,
        });
      }

      return {
        transcript: data.text.trim(),
        provider: this.name,
        model: this.model,
      };
    } catch (err) {
      if (err instanceof SttError) {
        throw err;
      }
      if (err instanceof Error && err.name === 'AbortError') {
        throw new SttError(`Speech-to-text timed out after ${input.timeoutMs} ms.`, {
          code: 'STT_TIMEOUT',
          retryable: true,
          httpStatus: 504,
        });
      }
      throw new SttError('Could not reach the speech-to-text provider.', {
        code: 'STT_FAILED',
        retryable: true,
        httpStatus: 502,
      });
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
