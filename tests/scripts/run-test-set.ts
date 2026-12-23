import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type {
  DictateResponse,
  DictationLanguage,
  HinglishScript,
} from '@dictation/shared';
import { readConfig } from '../../apps/backend/src/config';
import { MockCleanupProvider } from '../../apps/backend/src/providers/llm/mock';
import { MockSttProvider } from '../../apps/backend/src/providers/stt/mock';
import { createDictationServer } from '../../apps/backend/src/server';

const AUDIO_EXTS = new Set(['.webm', '.wav', '.mp3', '.m4a', '.ogg', '.flac']);
const TARGET_TOTAL_MS = 1500;
const PASS_RATIO = 0.9;

interface ManifestEntry {
  file: string;
  language?: DictationLanguage;
  hinglishScript?: HinglishScript;
  expectedType?: 'text' | 'table' | 'diagram';
  notes?: string;
}

interface ClipMetric {
  file: string;
  language: DictationLanguage;
  ok: boolean;
  httpStatus: number;
  type?: string;
  cleanupStatus?: string;
  sttAttempts?: number;
  parseMs?: number;
  sttMs?: number;
  llmMs?: number;
  backendTotalMs?: number;
  roundTripMs: number;
  under1500ms: boolean;
  errorCode?: string;
}

function mimeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.wav':
      return 'audio/wav';
    case '.mp3':
      return 'audio/mpeg';
    case '.m4a':
      return 'audio/mp4';
    case '.ogg':
      return 'audio/ogg';
    case '.flac':
      return 'audio/flac';
    default:
      return 'audio/webm';
  }
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const useMock = args.has('--mock');
  const showReview = args.has('--show-review');

  const rootDir = path.resolve(__dirname, '..', '..');
  const audioDir = path.join(rootDir, 'tests', 'audio');
  const reportDir = path.join(rootDir, 'tests', 'reports');
  const token = `eval-${crypto.randomUUID()}`;

  let backendUrl = process.env.DICTATION_BACKEND_URL?.trim() || 'http://127.0.0.1:4000';
  let mockServer: http.Server | null = null;

  try {
    let entries: ManifestEntry[] = [];
    const manifestPath = path.join(audioDir, 'manifest.json');
    try {
      const raw = await fs.readFile(manifestPath, 'utf8');
      const parsed = JSON.parse(raw) as ManifestEntry[];
      if (Array.isArray(parsed)) entries = parsed;
    } catch {
      // No manifest; discover audio files directly.
    }

    if (entries.length === 0) {
      try {
        const files = await fs.readdir(audioDir);
        entries = files
          .filter((f) => AUDIO_EXTS.has(path.extname(f).toLowerCase()))
          .sort()
          .map((file) => ({ file, language: 'auto', hinglishScript: 'roman' }));
      } catch {
        entries = [];
      }
    }

    if (entries.length === 0 && !useMock) {
      console.info(
        `No audio clips found in ${audioDir}.\n` +
          `Drop your ~50 recorded clips (.webm/.wav/.mp3/.m4a/.ogg) into tests/audio/ and re-run:\n` +
          `  npm run eval:testset\n` +
          `Or run a dry-run check of the runner itself with:\n` +
          `  npm run eval:testset -- --mock`
      );
      return;
    }

    if (useMock) {
      const cfg = readConfig({
        ...process.env,
        STT_PROVIDER: 'mock',
        LLM_PROVIDER: 'mock',
        RATE_LIMIT_PER_MINUTE: '200',
      });
      mockServer = createDictationServer({
        config: cfg,
        sttProvider: new MockSttProvider({
          transcript: 'um kal morning mein meeting hai, actually afternoon mein hai',
        }),
        llmProvider: new MockCleanupProvider(),
      });
      await new Promise<void>((r) => mockServer?.listen(0, '127.0.0.1', r));
      const { port } = mockServer.address() as AddressInfo;
      backendUrl = `http://127.0.0.1:${port}`;
      if (entries.length === 0) {
        entries = Array.from({ length: 10 }, (_, idx) => ({
          file: `__mock_clip_${idx + 1}.webm`,
          language: idx % 2 === 0 ? 'en' : 'hinglish',
          hinglishScript: 'roman',
        }));
      }
    }

    console.info(
      `Running ${entries.length} clip(s) against ${backendUrl} (${useMock ? 'MOCK' : 'LIVE'})...`
    );

    const results: ClipMetric[] = [];
    for (const entry of entries) {
      let bytes: Uint8Array;
      let mimeType: string;

      if (useMock && entry.file.startsWith('__mock_clip_')) {
        bytes = new Uint8Array(60 * 1024);
        bytes.set([0x1a, 0x45, 0xdf, 0xa3]);
        mimeType = 'audio/webm';
      } else {
        const fullPath = path.join(audioDir, entry.file);
        const buf = await fs.readFile(fullPath);
        bytes = new Uint8Array(buf);
        mimeType = mimeForExt(path.extname(entry.file));
      }

      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const form = new FormData();
      form.append('audio', new Blob([copy], { type: mimeType }), entry.file);
      form.append('language', entry.language ?? 'auto');
      form.append('hinglishScript', entry.hinglishScript ?? 'roman');

      const t0 = performance.now();
      try {
        const res = await fetch(`${backendUrl}/v1/dictate`, {
          method: 'POST',
          headers: { 'x-install-token': token },
          body: form,
        });
        const roundTripMs = Math.round(performance.now() - t0);

        if (!res.ok) {
          let errorCode = `HTTP_${res.status}`;
          try {
            const errBody = (await res.json()) as { error?: { code?: string } };
            if (errBody.error?.code) errorCode = errBody.error.code;
          } catch {
            // Keep HTTP status code.
          }
          results.push({
            file: entry.file,
            language: entry.language ?? 'auto',
            ok: false,
            httpStatus: res.status,
            roundTripMs,
            under1500ms: false,
            errorCode,
          });
          continue;
        }

        const data = (await res.json()) as DictateResponse;
        results.push({
          file: entry.file,
          language: entry.language ?? 'auto',
          ok: true,
          httpStatus: res.status,
          type: data.type,
          cleanupStatus: data.cleanupStatus,
          sttAttempts: data.timings.sttAttempts,
          parseMs: data.timings.parseMs,
          sttMs: data.timings.sttMs,
          llmMs: data.timings.llmMs,
          backendTotalMs: data.timings.backendTotalMs,
          roundTripMs,
          under1500ms: roundTripMs < TARGET_TOTAL_MS,
        });

        // Privacy rule: only print transcript locally when user explicitly passes --show-review.
        if (showReview) {
          console.info(
            `  [review] ${entry.file} type=${data.type} (${roundTripMs} ms)\n` +
              `    raw:   ${data.rawTranscript}\n` +
              `    clean: ${data.content}`
          );
        }
      } catch {
        const roundTripMs = Math.round(performance.now() - t0);
        results.push({
          file: entry.file,
          language: entry.language ?? 'auto',
          ok: false,
          httpStatus: 0,
          roundTripMs,
          under1500ms: false,
          errorCode: 'NETWORK_ERROR',
        });
      }
    }

    const okResults = results.filter((r) => r.ok);
    const rtts = okResults.map((r) => r.roundTripMs);
    const stts = okResults.map((r) => r.sttMs ?? 0);
    const llms = okResults.map((r) => r.llmMs ?? 0);
    const underBudget = okResults.filter((r) => r.under1500ms).length;
    const passMarkNeeded = Math.ceil(okResults.length * PASS_RATIO);
    const fallbackCount = okResults.filter(
      (r) => r.cleanupStatus && r.cleanupStatus !== 'ok' && r.cleanupStatus !== 'skipped_empty'
    ).length;

    const summary = {
      mode: useMock ? 'mock' : 'live',
      totalClips: results.length,
      succeeded: okResults.length,
      failed: results.length - okResults.length,
      fallbacks: fallbackCount,
      retriedStt: okResults.filter((r) => (r.sttAttempts ?? 1) > 1).length,
      latencyMs: {
        stt: { p50: percentile(stts, 0.5), p90: percentile(stts, 0.9), max: percentile(stts, 1) },
        llm: { p50: percentile(llms, 0.5), p90: percentile(llms, 0.9), max: percentile(llms, 1) },
        roundTrip: {
          p50: percentile(rtts, 0.5),
          p90: percentile(rtts, 0.9),
          max: percentile(rtts, 1),
        },
      },
      prdTarget1500ms: {
        under1500ms: underBudget,
        of: okResults.length,
        neededFor9of10: passMarkNeeded,
        passed: okResults.length > 0 && underBudget >= passMarkNeeded,
      },
    };

    await fs.mkdir(reportDir, { recursive: true });
    const reportPath = path.join(reportDir, `eval-report-${Date.now()}.json`);
    await fs.writeFile(reportPath, JSON.stringify({ summary, results }, null, 2), 'utf8');

    console.info('\n=== Evaluation Summary (timings only; no transcripts stored) ===');
    console.info(JSON.stringify(summary, null, 2));
    console.info(`Report saved: ${reportPath}`);
  } finally {
    if (mockServer) {
      await new Promise<void>((r) => mockServer?.close(() => r()));
    }
  }
}

void main();
