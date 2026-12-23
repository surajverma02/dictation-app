import {
  SttError,
  type SpeechToTextProvider,
  type SttInput,
  type SttOutput,
} from '../interfaces';

const DEEPGRAM_LISTEN_URL = 'https://api.deepgram.com/v1/listen';

export class DeepgramSttProvider implements SpeechToTextProvider {
  readonly name = 'deepgram';
  readonly model: string;
  private readonly apiKey: string;

  constructor(options: { apiKey: string; model?: string }) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model?.trim() || 'nova-3';
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async transcribe(input: SttInput): Promise<SttOutput> {
    if (!this.isConfigured()) {
      throw new SttError('Deepgram API key is not configured.', {
        code: 'STT_NOT_CONFIGURED',
        retryable: false,
        httpStatus: 503,
      });
    }

    const params = new URLSearchParams({
      model: this.model,
      smart_format: 'true',
      punctuate: 'true',
    });

    if (input.language === 'en' || input.language === 'hi') {
      params.set('language', input.language);
    } else {
      params.set('language', 'multi');
    }

    for (const term of input.personalDictionary.slice(0, 25)) {
      const cleaned = term.trim();
      if (cleaned) params.append('keyterm', cleaned);
    }

    const cleanMime = input.mimeType.split(';')[0].trim().toLowerCase() || 'audio/webm';
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), input.timeoutMs);

    try {
      const response = await fetch(`${DEEPGRAM_LISTEN_URL}?${params.toString()}`, {
        method: 'POST',
        headers: {
          Authorization: `Token ${this.apiKey}`,
          'content-type': cleanMime,
        },
        body: new Uint8Array(input.audioBytes),
        signal: controller.signal,
      });

      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        const msg =
          response.status === 401 || response.status === 403
            ? `Deepgram authentication failed (HTTP ${response.status}). Check your Deepgram API key.`
            : `Deepgram returned HTTP ${response.status}.`;
        throw new SttError(msg, {
          code: 'STT_FAILED',
          retryable,
          httpStatus: response.status === 429 ? 429 : 502,
        });
      }

      const data = (await response.json()) as {
        results?: {
          channels?: Array<{
            alternatives?: Array<{ transcript?: string }>;
          }>;
        };
      };
      const transcript =
        data.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? '';

      return { transcript, provider: this.name, model: this.model };
    } catch (err) {
      if (err instanceof SttError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new SttError(`Deepgram timed out after ${input.timeoutMs} ms.`, {
          code: 'STT_TIMEOUT',
          retryable: true,
          httpStatus: 504,
        });
      }
      throw new SttError('Could not reach Deepgram.', {
        code: 'STT_FAILED',
        retryable: true,
        httpStatus: 502,
      });
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
