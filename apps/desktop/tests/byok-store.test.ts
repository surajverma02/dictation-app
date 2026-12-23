import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { ByokStore, type SecretCipher } from '../src/main/byok-store';

function makeFakeCipher(available = true): SecretCipher {
  return {
    isAvailable: () => available,
    encrypt: (plain) => `ENC:${Buffer.from(plain, 'utf8').toString('base64')}`,
    decrypt: (cipher) =>
      Buffer.from(cipher.replace(/^ENC:/, ''), 'base64').toString('utf8'),
  };
}

describe('ByokStore', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length > 0) {
      const dir = dirs.pop();
      if (dir) await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('encrypts keys on disk, hides raw keys from public config, and builds request headers', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dictation-byok-'));
    dirs.push(dir);
    const file = path.join(dir, 'byok.json');

    const store = new ByokStore(file, makeFakeCipher(true));
    await store.init();

    const pub = await store.save({
      backendUrl: 'https://dictation-api.onrender.com///',
      sttProvider: 'deepgram',
      sttModel: 'nova-3',
      sttApiKey: 'dg-secret-123',
      llmProvider: 'claude',
      llmModel: 'claude-3-5-haiku-latest',
      llmApiKey: 'sk-ant-secret-456',
    });

    assert.equal(pub.backendUrl, 'https://dictation-api.onrender.com');
    assert.equal(pub.hasSttKey, true);
    assert.equal(pub.hasLlmKey, true);
    assert.ok(!JSON.stringify(pub).includes('dg-secret-123'));
    assert.ok(!JSON.stringify(pub).includes('sk-ant-secret-456'));

    const rawFile = await fs.readFile(file, 'utf8');
    assert.ok(!rawFile.includes('dg-secret-123'));
    assert.ok(!rawFile.includes('sk-ant-secret-456'));
    assert.ok(rawFile.includes('ENC:'));

    const headers = store.getRequestHeaders();
    assert.equal(headers['x-byok-stt-provider'], 'deepgram');
    assert.equal(headers['x-byok-stt-key'], 'dg-secret-123');
    assert.equal(headers['x-byok-stt-model'], 'nova-3');
    assert.equal(headers['x-byok-llm-provider'], 'claude');
    assert.equal(headers['x-byok-llm-key'], 'sk-ant-secret-456');
    assert.equal(headers['x-byok-llm-model'], 'claude-3-5-haiku-latest');

    // Leaving key undefined keeps existing saved key
    await store.save({ sttModel: 'nova-2' });
    assert.equal(store.getRequestHeaders()['x-byok-stt-key'], 'dg-secret-123');
    assert.equal(store.getRequestHeaders()['x-byok-stt-model'], 'nova-2');

    // Clear resets providers & removes keys
    const cleared = await store.clearKeys();
    assert.equal(cleared.hasSttKey, false);
    assert.equal(cleared.hasLlmKey, false);
    assert.equal(cleared.sttProvider, 'server');
    assert.deepEqual(store.getRequestHeaders(), {});
  });

  it('rejects non-http backend URLs and refuses to store plaintext keys when encryption is unavailable', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dictation-byok-fail-'));
    dirs.push(dir);

    const store = new ByokStore(path.join(dir, 'byok.json'), makeFakeCipher(false));
    await store.init();

    await assert.rejects(
      () => store.save({ backendUrl: 'javascript:alert(1)' }),
      /http:\/\//
    );
    await assert.rejects(
      () => store.save({ sttProvider: 'gemini', sttApiKey: 'AIza-secret' }),
      /DPAPI/
    );
  });
});
