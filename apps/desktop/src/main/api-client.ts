import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  DictateClientResult,
  DictateErrorBody,
  DictateRequestOptions,
  DictateResponse,
  HealthResponse,
} from '@dictation/shared';

const INSTALL_TOKEN_FILE = 'install-token.json';
const REQUEST_TIMEOUT_MS = 20_000;

export class DictationApiClient {
  private readonly defaultBaseUrl: string;
  private readonly tokenPath: string;
  private readonly getExtraHeaders?: () => Record<string, string>;
  private readonly getCustomBaseUrl?: () => string;
  private installToken: string | null = null;

  constructor(options: {
    baseUrl: string;
    userDataDir: string;
    getExtraHeaders?: () => Record<string, string>;
    getCustomBaseUrl?: () => string;
  }) {
    this.defaultBaseUrl = options.baseUrl.replace(/\/+$/, '');
    this.tokenPath = path.join(options.userDataDir, INSTALL_TOKEN_FILE);
    this.getExtraHeaders = options.getExtraHeaders;
    this.getCustomBaseUrl = options.getCustomBaseUrl;
  }

  getBaseUrl(): string {
    const override = this.getCustomBaseUrl?.().trim().replace(/\/+$/, '');
    return override || this.defaultBaseUrl;
  }

  async getInstallToken(): Promise<string> {
    if (this.installToken) {
      return this.installToken;
    }

    try {
      const raw = await fs.readFile(this.tokenPath, 'utf8');
      const parsed = JSON.parse(raw) as { token?: unknown };
      if (typeof parsed.token === 'string' && parsed.token.length >= 16) {
        this.installToken = parsed.token;
        return this.installToken;
      }
    } catch {
      // Missing or unreadable token file; generate a new one below.
    }

    const token = crypto.randomUUID();
    await fs.mkdir(path.dirname(this.tokenPath), { recursive: true });
    await fs.writeFile(this.tokenPath, JSON.stringify({ token }, null, 2), 'utf8');
    this.installToken = token;
    return token;
  }

  async checkHealth(): Promise<{ ok: boolean; health?: HealthResponse; error?: string }> {
    const baseUrl = this.getBaseUrl();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${baseUrl}/health`, { signal: controller.signal });
      if (!res.ok) {
        return { ok: false, error: `Backend returned HTTP ${res.status}.` };
      }
      const health = (await res.json()) as HealthResponse;
      return { ok: true, health };
    } catch {
      return {
        ok: false,
        error: `Cannot reach backend at ${baseUrl}. Check the URL in Settings -> Advanced.`,
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async dictate(params: {
    audioBytes: Uint8Array;
    mimeType: string;
    durationMs: number;
    options: DictateRequestOptions;
  }): Promise<DictateClientResult> {
    const token = await this.getInstallToken();
    const startedMs = performance.now();

    const baseMime = params.mimeType.split(';')[0].trim().toLowerCase() || 'audio/webm';
    const ext = baseMime.includes('ogg')
      ? '.ogg'
      : baseMime.includes('wav')
        ? '.wav'
        : baseMime.includes('mp4')
          ? '.m4a'
          : '.webm';

    const copy = new Uint8Array(params.audioBytes.byteLength);
    copy.set(params.audioBytes);

    const form = new FormData();
    form.append('audio', new Blob([copy], { type: baseMime }), `clip${ext}`);
    form.append('language', params.options.language);
    form.append('hinglishScript', params.options.hinglishScript);
    form.append('personalDictionary', JSON.stringify(params.options.personalDictionary));
    form.append('durationMs', String(Math.round(params.durationMs)));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    const baseUrl = this.getBaseUrl();
    const extraHeaders = this.getExtraHeaders?.() ?? {};

    try {
      const res = await fetch(`${baseUrl}/v1/dictate`, {
        method: 'POST',
        headers: {
          'x-install-token': token,
          ...extraHeaders,
        },
        body: form,
        signal: controller.signal,
      });

      const roundTripMs = Math.max(0, Math.round(performance.now() - startedMs));

      if (!res.ok) {
        let errorBody: DictateErrorBody['error'] = {
          code: 'INTERNAL_ERROR',
          message: `Backend returned HTTP ${res.status}.`,
          retryable: res.status >= 500 || res.status === 429,
        };
        try {
          const parsed = (await res.json()) as Partial<DictateErrorBody>;
          if (parsed.error?.message && parsed.error?.code) {
            errorBody = parsed.error;
          }
        } catch {
          // Keep fallback error message.
        }
        return {
          ok: false,
          error: errorBody,
          roundTripMs,
          keptForRetry: true,
        };
      }

      const response = (await res.json()) as DictateResponse;
      response.timings.roundTripMs = roundTripMs;

      return {
        ok: true,
        response,
        roundTripMs,
        keptForRetry: false,
      };
    } catch (err) {
      const roundTripMs = Math.max(0, Math.round(performance.now() - startedMs));
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      return {
        ok: false,
        error: {
          code: isTimeout ? 'STT_TIMEOUT' : 'NETWORK_ERROR',
          message: isTimeout
            ? `Backend request timed out after ${REQUEST_TIMEOUT_MS / 1000} s. Recording was kept — click Retry.`
            : `Could not reach backend at ${baseUrl}. Check that the backend is running, then click Retry.`,
          retryable: true,
        },
        roundTripMs,
        keptForRetry: true,
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
