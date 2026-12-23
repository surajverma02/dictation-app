import assert from 'node:assert/strict';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import type { DictateErrorBody, DictateResponse, HealthResponse } from '@dictation/shared';
import { readConfig, type BackendConfig } from '../src/config';
import { AnthropicLlmProvider } from '../src/providers/llm/anthropic-llm';
import { MockCleanupProvider } from '../src/providers/llm/mock';
import { OpenAiCompatibleLlmProvider } from '../src/providers/llm/openai-compatible-llm';
import { DeepgramSttProvider } from '../src/providers/stt/deepgram';
import { MockSttProvider } from '../src/providers/stt/mock';
import { OpenAiSttProvider } from '../src/providers/stt/openai-stt';
import { createDictationServer } from '../src/server';

const VALID_TOKEN = 'install-token-byok-test-12345';

function makeConfig(overrides?: Partial<BackendConfig>): BackendConfig {
  return {
    host: '127.0.0.1',
    port: 0,
    allowServerKeys: false,
    sttProvider: 'mock',
    llmProvider: 'mock',
    groqApiKey: '',
    groqSttModel: 'whisper-large-v3-turbo',
    groqLlmModel: 'openai/gpt-oss-20b',
    geminiApiKey: '',
    geminiSttModel: 'gemini-3.1-flash-lite',
    geminiLlmModel: 'gemini-3.1-flash-lite',
    sttTimeoutMs: 2000,
    llmTimeoutMs: 2000,
    rateLimitPerMinute: 30,
    maxAudioBytes: 1024 * 1024,
    maxAudioDurationMs: 120_000,
    ...overrides,
  };
}

function makeAudioForm(): FormData {
  const form = new FormData();
  form.append(
    'audio',
    new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2])], { type: 'audio/webm' }),
    'clip.webm'
  );
  form.append('language', 'en');
  return form;
}

describe('BYOK & Render readiness', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop();
      if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it('supports Render PORT env var, 0.0.0.0 default host, and ALLOW_SERVER_KEYS=false', () => {
    const renderCfg = readConfig({
      PORT: '10000',
      ALLOW_SERVER_KEYS: 'false',
    });
    assert.equal(renderCfg.port, 10000);
    assert.equal(renderCfg.host, '0.0.0.0');
    assert.equal(renderCfg.allowServerKeys, false);

    const localCfg = readConfig({
      BACKEND_PORT: '4123',
    });
    assert.equal(localCfg.port, 4123);
    assert.equal(localCfg.host, '127.0.0.1');
    assert.equal(localCfg.allowServerKeys, true);
  });

  it('constructs BYOK provider adapters cleanly and checks isConfigured()', () => {
    assert.equal(new DeepgramSttProvider({ apiKey: '' }).isConfigured(), false);
    assert.equal(new DeepgramSttProvider({ apiKey: 'dg-test' }).isConfigured(), true);
    assert.equal(new OpenAiSttProvider({ apiKey: '' }).isConfigured(), false);
    assert.equal(new OpenAiSttProvider({ apiKey: 'sk-test' }).model, 'gpt-4o-mini-transcribe');
    assert.equal(new AnthropicLlmProvider({ apiKey: '' }).isConfigured(), false);
    assert.equal(new AnthropicLlmProvider({ apiKey: 'sk-ant-test' }).name, 'claude');
    const grok = new OpenAiCompatibleLlmProvider({
      name: 'grok',
      apiKey: 'xai-test',
      model: 'grok-3-mini',
      endpointUrl: 'https://api.x.ai/v1/chat/completions',
    });
    assert.equal(grok.isConfigured(), true);
    assert.equal(grok.name, 'grok');
  });

  it('rejects requests without BYOK key when allowServerKeys=false and routes BYOK headers cleanly', async () => {
    let seenStt: { provider: string; model?: string; hasKey: boolean } | undefined;
    let seenLlm: { provider: string; model?: string; hasKey: boolean } | undefined;

    const server = createDictationServer({
      config: makeConfig({ allowServerKeys: false }),
      sttProvider: new MockSttProvider({ transcript: 'server key should not be used' }),
      llmProvider: new MockCleanupProvider({ customOutput: 'server llm should not be used' }),
      byokSttFactory: (byok) => {
        seenStt = { provider: byok.provider, model: byok.model, hasKey: byok.apiKey === 'user-stt-secret' };
        return new MockSttProvider({ transcript: 'byok hello world' });
      },
      byokLlmFactory: (byok) => {
        seenLlm = { provider: byok.provider, model: byok.model, hasKey: byok.apiKey === 'user-llm-secret' };
        return new MockCleanupProvider({ customOutput: 'Byok hello world.' });
      },
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const healthRes = await fetch(`${baseUrl}/health`);
    const health = (await healthRes.json()) as HealthResponse;
    assert.equal(health.allowServerKeys, false);
    assert.equal(health.byokSupported, true);
    assert.equal(health.sttProvider, 'byok');

    // No BYOK key -> 503 STT_NOT_CONFIGURED
    const noKeyRes = await fetch(`${baseUrl}/v1/dictate`, {
      method: 'POST',
      headers: { 'x-install-token': VALID_TOKEN },
      body: makeAudioForm(),
    });
    assert.equal(noKeyRes.status, 503);
    const noKeyErr = (await noKeyRes.json()) as DictateErrorBody;
    assert.equal(noKeyErr.error.code, 'STT_NOT_CONFIGURED');
    assert.equal(noKeyErr.error.retryable, false);

    // Invalid STT provider (e.g. claude is LLM-only) -> 400
    const badProviderRes = await fetch(`${baseUrl}/v1/dictate`, {
      method: 'POST',
      headers: {
        'x-install-token': VALID_TOKEN,
        'x-byok-stt-provider': 'claude',
        'x-byok-stt-key': 'user-stt-secret',
      },
      body: makeAudioForm(),
    });
    assert.equal(badProviderRes.status, 400);

    // Valid BYOK STT + LLM headers -> routed cleanly and keys never returned
    const okRes = await fetch(`${baseUrl}/v1/dictate`, {
      method: 'POST',
      headers: {
        'x-install-token': VALID_TOKEN,
        'x-byok-stt-provider': 'deepgram',
        'x-byok-stt-key': 'user-stt-secret',
        'x-byok-stt-model': 'nova-3',
        'x-byok-llm-provider': 'claude',
        'x-byok-llm-key': 'user-llm-secret',
        'x-byok-llm-model': 'claude-3-5-haiku-latest',
      },
      body: makeAudioForm(),
    });
    assert.equal(okRes.status, 200);
    const text = await okRes.text();
    assert.ok(!text.includes('user-stt-secret'));
    assert.ok(!text.includes('user-llm-secret'));
    const data = JSON.parse(text) as DictateResponse;
    assert.equal(data.content, 'Byok hello world.');
    assert.equal(data.cleanupStatus, 'ok');
    assert.deepEqual(seenStt, { provider: 'deepgram', model: 'nova-3', hasKey: true });
    assert.deepEqual(seenLlm, {
      provider: 'claude',
      model: 'claude-3-5-haiku-latest',
      hasKey: true,
    });
  });

  it('falls back cleanly when BYOK STT is sent without LLM key and allowServerKeys=false', async () => {
    const server = createDictationServer({
      config: makeConfig({ allowServerKeys: false }),
      sttProvider: new MockSttProvider({ transcript: 'unused' }),
      llmProvider: new MockCleanupProvider({ customOutput: 'unused' }),
      byokSttFactory: () => new MockSttProvider({ transcript: 'raw only transcript' }),
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const res = await fetch(`${baseUrl}/v1/dictate`, {
      method: 'POST',
      headers: {
        'x-install-token': VALID_TOKEN,
        'x-byok-stt-provider': 'openai',
        'x-byok-stt-key': 'sk-test',
      },
      body: makeAudioForm(),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as DictateResponse;
    assert.equal(data.content, 'raw only transcript');
    assert.equal(data.cleanupStatus, 'fallback_not_configured');
  });
});
