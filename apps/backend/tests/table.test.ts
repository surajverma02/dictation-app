import assert from 'node:assert/strict';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import {
  tableToCsv,
  tableToHtml,
  tableToMarkdown,
  type DictateResponse,
} from '@dictation/shared';
import type { BackendConfig } from '../src/config';
import {
  isExplicitTableCommand,
  parseAndValidateTableJson,
} from '../src/prompts/table';
import { MockCleanupProvider } from '../src/providers/llm/mock';
import { MockSttProvider } from '../src/providers/stt/mock';
import { createDictationServer } from '../src/server';

const VALID_TOKEN = 'install-token-table-test-1234';

function makeConfig(): BackendConfig {
  return {
    host: '127.0.0.1',
    port: 0,
    allowServerKeys: true,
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

describe('Tables feature (after Step 6)', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop();
      if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it('triggers table mode only on explicit commands and ignores ordinary speech', () => {
    assert.equal(isExplicitTableCommand('Make a table of Name and Score'), true);
    assert.equal(isExplicitTableCommand('um create a table of expenses'), true);
    assert.equal(isExplicitTableCommand('Please put this into a table'), true);
    assert.equal(isExplicitTableCommand('ek table banao with item and price'), true);

    assert.equal(isExplicitTableCommand('I bought a wooden table yesterday'), false);
    assert.equal(isExplicitTableCommand('Let us meet at the conference table at 4 pm'), false);
    assert.equal(isExplicitTableCommand('Remember to reserve a table for dinner'), false);
  });

  it('validates strict table JSON and rejects mismatched columns or bad JSON', () => {
    const ok = parseAndValidateTableJson(
      '```json\n{"title":"Lunch","headers":["Item","Price"],"rows":[["Tea","20"],["Samosa","15"]]}\n```'
    );
    assert.equal(ok.valid, true);
    if (ok.valid) {
      assert.equal(ok.table.title, 'Lunch');
      assert.equal(ok.table.rows.length, 2);
    }

    const badCols = parseAndValidateTableJson(
      '{"title":"Oops","headers":["A","B"],"rows":[["Only one"]]}'
    );
    assert.equal(badCols.valid, false);

    const badJson = parseAndValidateTableJson('not valid json');
    assert.equal(badJson.valid, false);

    const emptyRows = parseAndValidateTableJson(
      '{"title":"Marks","headers":["Name","Marks"],"rows":[]}'
    );
    assert.equal(emptyRows.valid, true);
    if (emptyRows.valid) {
      assert.deepEqual(emptyRows.table.rows, [['', '']]);
    }
  });

  it('formats tables to safe Markdown, styled Word HTML, and CSV', () => {
    const sample = {
      title: 'Q1 <Plan>',
      headers: ['Name', 'Notes'],
      rows: [['Alice', 'A | B & "quoted"']],
    };

    const md = tableToMarkdown(sample);
    assert.ok(md.includes('| Name | Notes |'));
    assert.ok(md.includes('| --- | --- |'));
    assert.ok(md.includes('A \\| B & "quoted"'));

    const html = tableToHtml(sample);
    assert.ok(html.includes('<table '));
    assert.ok(html.includes('&lt;Plan&gt;'));
    assert.ok(html.includes('A | B &amp; &quot;quoted&quot;'));
    assert.ok(html.includes('border:1px solid'));

    const csv = tableToCsv(sample);
    assert.equal(csv, 'Name,Notes\r\nAlice,"A | B & ""quoted"""');
  });

  it('returns structured table from backend when command is explicit', async () => {
    const server = createDictationServer({
      config: makeConfig(),
      sttProvider: new MockSttProvider({
        transcript: 'Make a table of Item and Price: Tea 20, Coffee 40',
      }),
      llmProvider: new MockCleanupProvider({
        customOutput: JSON.stringify({
          title: 'Drinks',
          headers: ['Item', 'Price'],
          rows: [
            ['Tea', '20'],
            ['Coffee', '40'],
          ],
        }),
      }),
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;

    const res = await fetch(`http://127.0.0.1:${port}/v1/dictate`, {
      method: 'POST',
      headers: { 'x-install-token': VALID_TOKEN },
      body: makeAudioForm(),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as DictateResponse;
    assert.equal(data.type, 'table');
    assert.equal(data.table?.title, 'Drinks');
    assert.equal(data.table?.rows.length, 2);
    assert.ok(data.content.includes('| Tea | 20 |'));
  });

  it('falls back to plain text when LLM returns invalid table data', async () => {
    const server = createDictationServer({
      config: makeConfig(),
      sttProvider: new MockSttProvider({
        transcript: 'Make a table of Item and Price',
      }),
      llmProvider: new MockCleanupProvider({
        customOutput: 'sorry I could not format that',
      }),
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;

    const res = await fetch(`http://127.0.0.1:${port}/v1/dictate`, {
      method: 'POST',
      headers: { 'x-install-token': VALID_TOKEN },
      body: makeAudioForm(),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as DictateResponse;
    assert.equal(data.type, 'text');
    assert.equal(data.table, undefined);
    assert.equal(data.content, 'Make a table of Item and Price');
    assert.equal(data.cleanupStatus, 'fallback_invalid');
  });
});
