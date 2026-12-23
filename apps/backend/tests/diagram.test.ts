import assert from 'node:assert/strict';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import {
  diagramToListText,
  diagramToMermaid,
  normalizeLinearDiagram,
  type DictateResponse,
} from '@dictation/shared';
import type { BackendConfig } from '../src/config';
import {
  isExplicitDiagramCommand,
  parseAndValidateDiagramJson,
} from '../src/prompts/diagram';
import { MockCleanupProvider } from '../src/providers/llm/mock';
import { MockSttProvider } from '../src/providers/stt/mock';
import { createDictationServer } from '../src/server';

const VALID_TOKEN = 'install-token-diagram-test-12';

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

describe('Flow diagrams feature (after Tables)', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop();
      if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it('triggers diagram mode only on explicit commands and ignores ordinary speech', () => {
    assert.equal(isExplicitDiagramCommand('Draw a flow diagram of Idea, Draft, Review, Ship'), true);
    assert.equal(isExplicitDiagramCommand('um create a flowchart for onboarding'), true);
    assert.equal(isExplicitDiagramCommand('ek flow diagram banao login process ka'), true);

    assert.equal(isExplicitDiagramCommand('I need to review the diagram tomorrow'), false);
    assert.equal(isExplicitDiagramCommand('We should improve our workflow this week'), false);
  });

  it('validates diagram JSON, enforces start/end ovals, and rejects broken edge refs', () => {
    const valid = parseAndValidateDiagramJson(
      JSON.stringify({
        title: 'Launch',
        nodes: [
          { id: 'n1', label: 'Idea', kind: 'step' },
          { id: 'n2', label: 'Draft', kind: 'step' },
          { id: 'n3', label: 'Ship', kind: 'step' },
        ],
        edges: [],
      })
    );
    assert.equal(valid.valid, true);
    if (valid.valid) {
      assert.equal(valid.diagram.nodes[0].kind, 'start');
      assert.equal(valid.diagram.nodes[1].kind, 'step');
      assert.equal(valid.diagram.nodes[2].kind, 'end');
      assert.equal(valid.diagram.edges.length, 2);
    }

    const brokenEdge = parseAndValidateDiagramJson(
      JSON.stringify({
        title: 'Broken',
        nodes: [
          { id: 'n1', label: 'Start', kind: 'start' },
          { id: 'n2', label: 'End', kind: 'end' },
        ],
        edges: [{ from: 'n1', to: 'missing_node' }],
      })
    );
    assert.equal(brokenEdge.valid, false);
  });

  it('generates clean Mermaid flowchart LR and numbered list fallback', () => {
    const d = normalizeLinearDiagram('Product Flow', ['Idea', 'Draft', 'Review', 'Ship']);
    const mermaid = diagramToMermaid(d);
    assert.ok(mermaid.startsWith('flowchart LR'));
    assert.ok(mermaid.includes('n1(["Idea"])'));
    assert.ok(mermaid.includes('n2["Draft"]'));
    assert.ok(mermaid.includes('n4(["Ship"])'));
    assert.ok(mermaid.includes('n1 --> n2'));
    assert.ok(mermaid.includes('n3 --> n4'));

    const list = diagramToListText(d);
    assert.ok(list.includes('1. Idea'));
    assert.ok(list.includes('4. Ship'));
  });

  it('returns diagram response from backend and falls back to plain text on invalid JSON', async () => {
    const okServer = createDictationServer({
      config: makeConfig(),
      sttProvider: new MockSttProvider({
        transcript: 'Draw a flow diagram of Idea, Draft, Ship',
      }),
      llmProvider: new MockCleanupProvider({
        customOutput: JSON.stringify({
          title: 'Simple Flow',
          nodes: [
            { id: 'n1', label: 'Idea', kind: 'start' },
            { id: 'n2', label: 'Draft', kind: 'step' },
            { id: 'n3', label: 'Ship', kind: 'end' },
          ],
          edges: [
            { from: 'n1', to: 'n2' },
            { from: 'n2', to: 'n3' },
          ],
        }),
      }),
    });
    servers.push(okServer);
    await new Promise<void>((r) => okServer.listen(0, '127.0.0.1', r));
    const okPort = (okServer.address() as AddressInfo).port;

    const okRes = await fetch(`http://127.0.0.1:${okPort}/v1/dictate`, {
      method: 'POST',
      headers: { 'x-install-token': VALID_TOKEN },
      body: makeAudioForm(),
    });
    assert.equal(okRes.status, 200);
    const okData = (await okRes.json()) as DictateResponse;
    assert.equal(okData.type, 'diagram');
    assert.equal(okData.diagram?.nodes.length, 3);
    assert.ok(okData.content.startsWith('flowchart LR'));

    const badServer = createDictationServer({
      config: makeConfig(),
      sttProvider: new MockSttProvider({
        transcript: 'Draw a flow diagram of Idea and Ship',
      }),
      llmProvider: new MockCleanupProvider({
        customOutput: 'not json at all',
      }),
    });
    servers.push(badServer);
    await new Promise<void>((r) => badServer.listen(0, '127.0.0.1', r));
    const badPort = (badServer.address() as AddressInfo).port;

    const badRes = await fetch(`http://127.0.0.1:${badPort}/v1/dictate`, {
      method: 'POST',
      headers: { 'x-install-token': VALID_TOKEN },
      body: makeAudioForm(),
    });
    assert.equal(badRes.status, 200);
    const badData = (await badRes.json()) as DictateResponse;
    assert.equal(badData.type, 'text');
    assert.equal(badData.diagram, undefined);
    assert.equal(badData.cleanupStatus, 'fallback_invalid');
  });
});
