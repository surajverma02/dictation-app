import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BYOK_LLM_DEFAULTS,
  BYOK_STT_DEFAULTS,
  type ByokLlmProvider,
  type ByokPublicConfig,
  type ByokSttProvider,
  type SaveByokInput,
} from '@dictation/shared';

export interface SecretCipher {
  isAvailable(): boolean;
  encrypt(plainText: string): string;
  decrypt(cipherText: string): string;
}

interface StoredByokFile {
  backendUrl?: string;
  sttProvider?: ByokSttProvider;
  sttModel?: string;
  sttApiKeyEnc?: string;
  llmProvider?: ByokLlmProvider;
  llmModel?: string;
  llmApiKeyEnc?: string;
}

export interface ByokSecrets {
  backendUrl: string;
  sttProvider: ByokSttProvider;
  sttModel: string;
  sttApiKey: string;
  llmProvider: ByokLlmProvider;
  llmModel: string;
  llmApiKey: string;
}

const VALID_STT_PROVIDERS = new Set<ByokSttProvider>([
  'server',
  'gemini',
  'groq',
  'openai',
  'deepgram',
]);
const VALID_LLM_PROVIDERS = new Set<ByokLlmProvider>([
  'server',
  'gemini',
  'claude',
  'openai',
  'groq',
  'grok',
]);

function stripSurroundingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function normalizeBackendUrl(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Backend URL must be a valid http:// or https:// URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Backend URL must start with http:// or https://.');
  }
  return trimmed;
}

export class ByokStore {
  private readonly filePath: string;
  private readonly cipher: SecretCipher;
  private data: StoredByokFile = {
    backendUrl: '',
    sttProvider: 'server',
    sttModel: '',
    llmProvider: 'server',
    llmModel: '',
  };

  constructor(filePath: string, cipher: SecretCipher) {
    this.filePath = filePath;
    this.cipher = cipher;
  }

  async init(): Promise<ByokPublicConfig> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as StoredByokFile;
      this.data = {
        backendUrl: typeof parsed.backendUrl === 'string' ? parsed.backendUrl : '',
        sttProvider:
          parsed.sttProvider && VALID_STT_PROVIDERS.has(parsed.sttProvider)
            ? parsed.sttProvider
            : 'server',
        sttModel: typeof parsed.sttModel === 'string' ? parsed.sttModel : '',
        sttApiKeyEnc: typeof parsed.sttApiKeyEnc === 'string' ? parsed.sttApiKeyEnc : undefined,
        llmProvider:
          parsed.llmProvider && VALID_LLM_PROVIDERS.has(parsed.llmProvider)
            ? parsed.llmProvider
            : 'server',
        llmModel: typeof parsed.llmModel === 'string' ? parsed.llmModel : '',
        llmApiKeyEnc: typeof parsed.llmApiKeyEnc === 'string' ? parsed.llmApiKeyEnc : undefined,
      };
    } catch {
      // Missing or unreadable file; keep defaults.
    }
    return this.getPublicConfig();
  }

  getPublicConfig(): ByokPublicConfig {
    return {
      backendUrl: this.data.backendUrl ?? '',
      sttProvider: this.data.sttProvider ?? 'server',
      sttModel: this.data.sttModel ?? '',
      hasSttKey: Boolean(this.data.sttApiKeyEnc),
      llmProvider: this.data.llmProvider ?? 'server',
      llmModel: this.data.llmModel ?? '',
      hasLlmKey: Boolean(this.data.llmApiKeyEnc),
      encryptionAvailable: this.cipher.isAvailable(),
    };
  }

  getSecrets(): ByokSecrets {
    let sttApiKey = '';
    let llmApiKey = '';
    if (this.data.sttApiKeyEnc && this.cipher.isAvailable()) {
      try {
        sttApiKey = this.cipher.decrypt(this.data.sttApiKeyEnc).trim();
      } catch {
        sttApiKey = '';
      }
    }
    if (this.data.llmApiKeyEnc && this.cipher.isAvailable()) {
      try {
        llmApiKey = this.cipher.decrypt(this.data.llmApiKeyEnc).trim();
      } catch {
        llmApiKey = '';
      }
    }

    const sttProvider = this.data.sttProvider ?? 'server';
    const llmProvider = this.data.llmProvider ?? 'server';
    return {
      backendUrl: this.data.backendUrl ?? '',
      sttProvider,
      sttModel:
        this.data.sttModel?.trim() ||
        (sttProvider !== 'server' ? BYOK_STT_DEFAULTS[sttProvider] : ''),
      sttApiKey,
      llmProvider,
      llmModel:
        this.data.llmModel?.trim() ||
        (llmProvider !== 'server' ? BYOK_LLM_DEFAULTS[llmProvider] : ''),
      llmApiKey,
    };
  }

  /**
   * Builds per-request HTTP headers for outgoing backend calls.
   * Never log the returned object because it may contain user API keys.
   */
  getRequestHeaders(): Record<string, string> {
    const secrets = this.getSecrets();
    const headers: Record<string, string> = {};
    if (secrets.sttProvider !== 'server' && secrets.sttApiKey) {
      headers['x-byok-stt-provider'] = secrets.sttProvider;
      headers['x-byok-stt-key'] = secrets.sttApiKey;
      if (secrets.sttModel) headers['x-byok-stt-model'] = secrets.sttModel;
    }
    if (secrets.llmProvider !== 'server' && secrets.llmApiKey) {
      headers['x-byok-llm-provider'] = secrets.llmProvider;
      headers['x-byok-llm-key'] = secrets.llmApiKey;
      if (secrets.llmModel) headers['x-byok-llm-model'] = secrets.llmModel;
    }
    return headers;
  }

  async save(input: SaveByokInput): Promise<ByokPublicConfig> {
    const next: StoredByokFile = { ...this.data };

    if (input.backendUrl !== undefined) {
      next.backendUrl = normalizeBackendUrl(input.backendUrl);
    }

    if (input.sttProvider !== undefined) {
      if (!VALID_STT_PROVIDERS.has(input.sttProvider)) {
        throw new Error(`Unsupported STT provider: ${input.sttProvider}`);
      }
      next.sttProvider = input.sttProvider;
    }

    if (input.sttModel !== undefined) {
      next.sttModel = input.sttModel.trim();
    }

    if (input.sttApiKey !== undefined) {
      const trimmed = stripSurroundingQuotes(input.sttApiKey);
      if (trimmed === '') {
        delete next.sttApiKeyEnc;
      } else {
        if (!this.cipher.isAvailable()) {
          throw new Error(
            'Windows secure encryption (DPAPI) is unavailable on this system. Key was not saved.'
          );
        }
        next.sttApiKeyEnc = this.cipher.encrypt(trimmed);
      }
    }

    if (input.llmProvider !== undefined) {
      if (!VALID_LLM_PROVIDERS.has(input.llmProvider)) {
        throw new Error(`Unsupported LLM provider: ${input.llmProvider}`);
      }
      next.llmProvider = input.llmProvider;
    }

    if (input.llmModel !== undefined) {
      next.llmModel = input.llmModel.trim();
    }

    if (input.llmApiKey !== undefined) {
      const trimmed = stripSurroundingQuotes(input.llmApiKey);
      if (trimmed === '') {
        delete next.llmApiKeyEnc;
      } else {
        if (!this.cipher.isAvailable()) {
          throw new Error(
            'Windows secure encryption (DPAPI) is unavailable on this system. Key was not saved.'
          );
        }
        next.llmApiKeyEnc = this.cipher.encrypt(trimmed);
      }
    }

    this.data = next;
    await this.persist();
    return this.getPublicConfig();
  }

  async clearKeys(): Promise<ByokPublicConfig> {
    this.data = {
      ...this.data,
      sttProvider: 'server',
      sttModel: '',
      llmProvider: 'server',
      llmModel: '',
    };
    delete this.data.sttApiKeyEnc;
    delete this.data.llmApiKeyEnc;
    await this.persist();
    return this.getPublicConfig();
  }

  private async persist(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
  }
}
