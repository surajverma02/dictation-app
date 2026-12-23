import crypto from 'node:crypto';
import http from 'node:http';
import { z } from 'zod';
import {
  diagramToMermaid,
  tableToMarkdown,
  type ByokLlmProvider,
  type ByokSttProvider,
  type CleanupStatus,
  type DiagramData,
  type DictateErrorBody,
  type DictateErrorCode,
  type DictateResultType,
  type DictateResponse,
  type HealthResponse,
  type TableData,
} from '@dictation/shared';
import type { BackendConfig } from './config';
import { logBackendError, logDictate } from './logger';
import { validateCleanupOutput } from './prompts/cleanup';
import {
  buildDiagramSystemPrompt,
  isExplicitDiagramCommand,
  parseAndValidateDiagramJson,
} from './prompts/diagram';
import {
  buildTableSystemPrompt,
  isExplicitTableCommand,
  parseAndValidateTableJson,
} from './prompts/table';
import {
  LlmError,
  SttError,
  type CleanupLLMProvider,
  type LlmCleanupOutput,
  type SpeechToTextProvider,
  type SttOutput,
} from './providers/interfaces';
import {
  createByokLlmProvider,
  type ByokLlmRequest,
} from './providers/llm/factory';
import {
  createByokSttProvider,
  type ByokSttRequest,
} from './providers/stt/factory';
import { InstallRateLimiter, isValidInstallToken } from './rate-limit';

const MULTIPART_OVERHEAD_BYTES = 64 * 1024;
const MODEL_NAME_RE = /^[a-zA-Z0-9._:/-]{1,120}$/;
const BYOK_STT_SET = new Set<Exclude<ByokSttProvider, 'server'>>([
  'gemini',
  'groq',
  'openai',
  'deepgram',
]);
const BYOK_LLM_SET = new Set<Exclude<ByokLlmProvider, 'server'>>([
  'gemini',
  'claude',
  'openai',
  'groq',
  'grok',
]);

function readHeader(req: http.IncomingMessage, name: string): string {
  const value = req.headers[name];
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === 'string' ? raw.trim() : '';
}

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

function parseByokSttHeaders(
  req: http.IncomingMessage
): { ok: true; byok?: ByokSttRequest } | { ok: false; message: string } {
  const provider = readHeader(req, 'x-byok-stt-provider').toLowerCase();
  const apiKey = stripSurroundingQuotes(readHeader(req, 'x-byok-stt-key'));
  const model = readHeader(req, 'x-byok-stt-model');

  if (!provider || provider === 'server') {
    return { ok: true };
  }
  if (!BYOK_STT_SET.has(provider as Exclude<ByokSttProvider, 'server'>)) {
    return {
      ok: false,
      message: `Unsupported STT provider "${provider}". Choose gemini, groq, openai, or deepgram.`,
    };
  }
  if (!apiKey) {
    return { ok: true };
  }
  if (apiKey.length > 512) {
    return { ok: false, message: 'STT API key header is too long.' };
  }
  if (model && !MODEL_NAME_RE.test(model)) {
    return { ok: false, message: 'Invalid STT model identifier.' };
  }
  return {
    ok: true,
    byok: {
      provider: provider as Exclude<ByokSttProvider, 'server'>,
      apiKey,
      model: model || undefined,
    },
  };
}

function parseByokLlmHeaders(
  req: http.IncomingMessage
): { ok: true; byok?: ByokLlmRequest } | { ok: false; message: string } {
  const provider = readHeader(req, 'x-byok-llm-provider').toLowerCase();
  const apiKey = stripSurroundingQuotes(readHeader(req, 'x-byok-llm-key'));
  const model = readHeader(req, 'x-byok-llm-model');

  if (!provider || provider === 'server') {
    return { ok: true };
  }
  if (!BYOK_LLM_SET.has(provider as Exclude<ByokLlmProvider, 'server'>)) {
    return {
      ok: false,
      message: `Unsupported LLM provider "${provider}". Choose gemini, claude, openai, groq, or grok.`,
    };
  }
  if (!apiKey) {
    return { ok: true };
  }
  if (apiKey.length > 512) {
    return { ok: false, message: 'LLM API key header is too long.' };
  }
  if (model && !MODEL_NAME_RE.test(model)) {
    return { ok: false, message: 'Invalid LLM model identifier.' };
  }
  return {
    ok: true,
    byok: {
      provider: provider as Exclude<ByokLlmProvider, 'server'>,
      apiKey,
      model: model || undefined,
    },
  };
}

const LanguageSchema = z.enum(['auto', 'en', 'hi', 'hinglish']).default('auto');
const ScriptSchema = z.enum(['roman', 'devanagari']).default('roman');
const DictionarySchema = z.array(z.string().trim().min(1).max(60)).max(50).default([]);

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function sendError(
  res: http.ServerResponse,
  status: number,
  code: DictateErrorCode,
  message: string,
  retryable: boolean,
  requestId?: string,
  extraHeaders?: Record<string, string>
): void {
  const body: DictateErrorBody = {
    error: { code, message, retryable },
    requestId,
  };
  sendJson(res, status, body, extraHeaders);
}

class PayloadTooLargeError extends Error {}

async function readBodyInMemory(
  req: http.IncomingMessage,
  maxBytes: number
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      throw new PayloadTooLargeError(`Upload exceeded ${maxBytes} bytes.`);
    }
    chunks.push(buf);
  }

  return Buffer.concat(chunks, total);
}

function parseDictionaryField(raw: FormDataEntryValue | null): string[] | null {
  if (raw === null || raw === '') return [];
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const result = DictionarySchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export interface CreateServerOptions {
  config: BackendConfig;
  sttProvider: SpeechToTextProvider;
  llmProvider?: CleanupLLMProvider;
  /** Optional factories for unit tests verifying BYOK routing without real network calls. */
  byokSttFactory?: (byok: ByokSttRequest) => SpeechToTextProvider;
  byokLlmFactory?: (byok: ByokLlmRequest) => CleanupLLMProvider;
}

export function createDictationServer(options: CreateServerOptions): http.Server {
  const {
    config,
    sttProvider,
    llmProvider,
    byokSttFactory = createByokSttProvider,
    byokLlmFactory = createByokLlmProvider,
  } = options;
  const allowServerKeys = config.allowServerKeys !== false;
  const rateLimiter = new InstallRateLimiter(config.rateLimitPerMinute);

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      logBackendError(`unhandled request error: ${message}`);
      if (!res.headersSent) {
        sendError(res, 500, 'INTERNAL_ERROR', 'Unexpected backend error.', true);
      }
    });
  });

  async function handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/health') {
      const health: HealthResponse = {
        status: 'ok',
        sttProvider: allowServerKeys ? sttProvider.name : 'byok',
        sttConfigured: allowServerKeys ? sttProvider.isConfigured() : true,
        llmProvider: allowServerKeys ? (llmProvider?.name ?? 'none') : 'byok',
        llmConfigured: allowServerKeys ? (llmProvider?.isConfigured() ?? false) : true,
        allowServerKeys,
        byokSupported: true,
        maxAudioBytes: config.maxAudioBytes,
        maxDurationMs: config.maxAudioDurationMs,
      };
      sendJson(res, 200, health);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/v1/dictate') {
      await handleDictate(req, res);
      return;
    }

    sendError(res, 404, 'INVALID_REQUEST', 'Endpoint not found.', false);
  }

  async function handleDictate(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const startedMs = performance.now();
    const requestId = crypto.randomBytes(6).toString('hex');

    const rawToken = req.headers['x-install-token'];
    const token = Array.isArray(rawToken) ? rawToken[0] : rawToken;
    if (!isValidInstallToken(token)) {
      const backendTotalMs = Math.round(performance.now() - startedMs);
      logDictate({ requestId, status: 401, backendTotalMs, errorCode: 'INVALID_TOKEN' });
      sendError(
        res,
        401,
        'INVALID_TOKEN',
        'Missing or invalid install token.',
        false,
        requestId
      );
      return;
    }

    const limit = rateLimiter.check(token);
    if (!limit.allowed) {
      const backendTotalMs = Math.round(performance.now() - startedMs);
      logDictate({ requestId, status: 429, backendTotalMs, errorCode: 'RATE_LIMITED' });
      sendError(
        res,
        429,
        'RATE_LIMITED',
        `Too many requests. Please wait ${limit.retryAfterSec} s and retry.`,
        true,
        requestId,
        { 'retry-after': String(limit.retryAfterSec) }
      );
      return;
    }

    const contentType = req.headers['content-type'] ?? '';
    if (!contentType.toLowerCase().includes('multipart/form-data')) {
      const backendTotalMs = Math.round(performance.now() - startedMs);
      logDictate({ requestId, status: 400, backendTotalMs, errorCode: 'INVALID_REQUEST' });
      sendError(
        res,
        400,
        'INVALID_REQUEST',
        'Expected multipart/form-data request.',
        false,
        requestId
      );
      return;
    }

    const parseStartMs = performance.now();

    const parsedSttByok = parseByokSttHeaders(req);
    if (!parsedSttByok.ok) {
      const backendTotalMs = Math.round(performance.now() - startedMs);
      logDictate({ requestId, status: 400, backendTotalMs, errorCode: 'INVALID_REQUEST' });
      sendError(res, 400, 'INVALID_REQUEST', parsedSttByok.message, false, requestId);
      return;
    }

    const parsedLlmByok = parseByokLlmHeaders(req);
    if (!parsedLlmByok.ok) {
      const backendTotalMs = Math.round(performance.now() - startedMs);
      logDictate({ requestId, status: 400, backendTotalMs, errorCode: 'INVALID_REQUEST' });
      sendError(res, 400, 'INVALID_REQUEST', parsedLlmByok.message, false, requestId);
      return;
    }

    let activeSttProvider: SpeechToTextProvider | undefined;
    if (parsedSttByok.byok) {
      activeSttProvider = byokSttFactory(parsedSttByok.byok);
    } else if (allowServerKeys) {
      activeSttProvider = sttProvider;
    }

    if (!activeSttProvider) {
      const backendTotalMs = Math.round(performance.now() - startedMs);
      logDictate({ requestId, status: 503, backendTotalMs, errorCode: 'STT_NOT_CONFIGURED' });
      sendError(
        res,
        503,
        'STT_NOT_CONFIGURED',
        'No API key configured. Open Settings -> Advanced and add your own Speech-to-Text API key.',
        false,
        requestId
      );
      return;
    }

    const activeLlmProvider: CleanupLLMProvider | undefined = parsedLlmByok.byok
      ? byokLlmFactory(parsedLlmByok.byok)
      : allowServerKeys
        ? llmProvider
        : undefined;

    let rawBody: Buffer;
    try {
      rawBody = await readBodyInMemory(req, config.maxAudioBytes + MULTIPART_OVERHEAD_BYTES);
    } catch (err) {
      const backendTotalMs = Math.round(performance.now() - startedMs);
      if (err instanceof PayloadTooLargeError) {
        logDictate({
          requestId,
          status: 413,
          backendTotalMs,
          errorCode: 'PAYLOAD_TOO_LARGE',
        });
        sendError(
          res,
          413,
          'PAYLOAD_TOO_LARGE',
          `Audio exceeds max size (${Math.round(config.maxAudioBytes / (1024 * 1024))} MB).`,
          false,
          requestId
        );
        return;
      }
      throw err;
    }

    let form: FormData;
    try {
      const bodyBytes = new Uint8Array(rawBody);
      form = await new Response(bodyBytes, {
        headers: { 'content-type': contentType },
      }).formData();
    } catch {
      const backendTotalMs = Math.round(performance.now() - startedMs);
      logDictate({ requestId, status: 400, backendTotalMs, errorCode: 'INVALID_REQUEST' });
      sendError(
        res,
        400,
        'INVALID_REQUEST',
        'Could not parse multipart upload.',
        false,
        requestId
      );
      return;
    }

    const audioEntry = form.get('audio');
    if (!(audioEntry instanceof File) || audioEntry.size === 0) {
      const backendTotalMs = Math.round(performance.now() - startedMs);
      logDictate({ requestId, status: 400, backendTotalMs, errorCode: 'INVALID_REQUEST' });
      sendError(
        res,
        400,
        'INVALID_REQUEST',
        'Missing or empty audio file.',
        false,
        requestId
      );
      return;
    }

    if (audioEntry.size > config.maxAudioBytes) {
      const backendTotalMs = Math.round(performance.now() - startedMs);
      logDictate({
        requestId,
        status: 413,
        audioBytes: audioEntry.size,
        backendTotalMs,
        errorCode: 'PAYLOAD_TOO_LARGE',
      });
      sendError(
        res,
        413,
        'PAYLOAD_TOO_LARGE',
        `Audio exceeds max size (${Math.round(config.maxAudioBytes / (1024 * 1024))} MB).`,
        false,
        requestId
      );
      return;
    }

    const mimeType = audioEntry.type || 'audio/webm';
    if (!mimeType.toLowerCase().startsWith('audio/')) {
      const backendTotalMs = Math.round(performance.now() - startedMs);
      logDictate({ requestId, status: 400, backendTotalMs, errorCode: 'INVALID_REQUEST' });
      sendError(
        res,
        400,
        'INVALID_REQUEST',
        `Unsupported audio content type: ${mimeType}`,
        false,
        requestId
      );
      return;
    }

    const durationRaw = form.get('durationMs');
    let audioDurationMs: number | undefined;
    if (typeof durationRaw === 'string' && durationRaw.length > 0) {
      const parsed = Number.parseFloat(durationRaw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        const backendTotalMs = Math.round(performance.now() - startedMs);
        logDictate({ requestId, status: 400, backendTotalMs, errorCode: 'INVALID_REQUEST' });
        sendError(res, 400, 'INVALID_REQUEST', 'Invalid durationMs.', false, requestId);
        return;
      }
      audioDurationMs = Math.round(parsed);
      if (audioDurationMs > config.maxAudioDurationMs) {
        const backendTotalMs = Math.round(performance.now() - startedMs);
        logDictate({
          requestId,
          status: 400,
          audioBytes: audioEntry.size,
          audioDurationMs,
          backendTotalMs,
          errorCode: 'AUDIO_TOO_LONG',
        });
        sendError(
          res,
          400,
          'AUDIO_TOO_LONG',
          `Recording exceeds max length (${Math.round(config.maxAudioDurationMs / 1000)} s).`,
          false,
          requestId
        );
        return;
      }
    }

    const langResult = LanguageSchema.safeParse(form.get('language') ?? undefined);
    const scriptResult = ScriptSchema.safeParse(form.get('hinglishScript') ?? undefined);
    const personalDictionary = parseDictionaryField(form.get('personalDictionary'));
    if (!langResult.success || !scriptResult.success || personalDictionary === null) {
      const backendTotalMs = Math.round(performance.now() - startedMs);
      logDictate({ requestId, status: 400, backendTotalMs, errorCode: 'INVALID_REQUEST' });
      sendError(
        res,
        400,
        'INVALID_REQUEST',
        'Invalid language, hinglishScript, or personalDictionary field.',
        false,
        requestId
      );
      return;
    }

    const audioBuffer = await audioEntry.arrayBuffer();
    const audioBytes = new Uint8Array(audioBuffer);
    const parseMs = Math.max(0, Math.round(performance.now() - parseStartMs));

    const sttStartMs = performance.now();
    let sttAttempts = 0;
    let sttOutput: SttOutput | undefined;
    let lastSttErr: SttError | undefined;

    // PRD rule: Speech-to-text fails -> retry once, then show the error.
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      sttAttempts = attempt;
      try {
        sttOutput = await activeSttProvider.transcribe({
          audioBytes,
          mimeType,
          language: langResult.data,
          hinglishScript: scriptResult.data,
          personalDictionary,
          timeoutMs: config.sttTimeoutMs,
        });
        lastSttErr = undefined;
        break;
      } catch (err) {
        if (err instanceof SttError) {
          lastSttErr = err;
          if (!err.retryable || attempt === 2) {
            break;
          }
          continue;
        }
        lastSttErr = new SttError('Unexpected speech-to-text failure.', {
          code: 'STT_FAILED',
          retryable: true,
          httpStatus: 502,
        });
        if (attempt === 2) break;
      }
    }

    const sttMs = Math.max(0, Math.round(performance.now() - sttStartMs));

    if (!sttOutput || lastSttErr) {
      const backendTotalMs = Math.max(0, Math.round(performance.now() - startedMs));
      const errorToSend =
        lastSttErr ??
        new SttError('Speech-to-text failed.', {
          code: 'STT_FAILED',
          retryable: true,
          httpStatus: 502,
        });
      logDictate({
        requestId,
        status: errorToSend.httpStatus,
        provider: activeSttProvider.name,
        model: activeSttProvider.model,
        language: langResult.data,
        audioBytes: audioBytes.byteLength,
        audioDurationMs,
        parseMs,
        sttMs,
        sttAttempts,
        backendTotalMs,
        errorCode: errorToSend.code,
        upstreamStatus: errorToSend.upstreamStatus,
      });
      sendError(
        res,
        errorToSend.httpStatus,
        errorToSend.code,
        errorToSend.message,
        errorToSend.retryable,
        requestId
      );
      return;
    }

    // Step 5 + Tables & Diagrams: Explicit command triggers structured JSON;
    // ordinary speech uses fast plain-text cleanup and is never reshaped.
    let resultType: DictateResultType = 'text';
    let finalContent = sttOutput.transcript;
    let tableData: TableData | undefined;
    let diagramData: DiagramData | undefined;
    let cleanupStatus: CleanupStatus = 'skipped_empty';
    let llmMs = 0;
    let llmOutput: LlmCleanupOutput | undefined;

    if (sttOutput.transcript.trim().length > 0) {
      if (!activeLlmProvider || !activeLlmProvider.isConfigured()) {
        cleanupStatus = 'fallback_not_configured';
      } else {
        const wantsDiagram = isExplicitDiagramCommand(sttOutput.transcript);
        const wantsTable = !wantsDiagram && isExplicitTableCommand(sttOutput.transcript);
        const llmStartMs = performance.now();
        try {
          if (wantsDiagram) {
            llmOutput = await activeLlmProvider.cleanup({
              rawTranscript: sttOutput.transcript,
              language: langResult.data,
              hinglishScript: scriptResult.data,
              personalDictionary,
              timeoutMs: Math.max(config.llmTimeoutMs, 6000),
              systemPromptOverride: buildDiagramSystemPrompt({
                language: langResult.data,
                hinglishScript: scriptResult.data,
                personalDictionary,
              }),
              expectJson: true,
            });
            const parsedDiagram = parseAndValidateDiagramJson(llmOutput.cleanedText);
            if (parsedDiagram.valid) {
              resultType = 'diagram';
              diagramData = parsedDiagram.diagram;
              finalContent = diagramToMermaid(parsedDiagram.diagram);
              cleanupStatus = 'ok';
            } else {
              // PRD rule: Diagram data is invalid -> show it as plain text.
              cleanupStatus = 'fallback_invalid';
            }
          } else if (wantsTable) {
            llmOutput = await activeLlmProvider.cleanup({
              rawTranscript: sttOutput.transcript,
              language: langResult.data,
              hinglishScript: scriptResult.data,
              personalDictionary,
              timeoutMs: Math.max(config.llmTimeoutMs, 6000),
              systemPromptOverride: buildTableSystemPrompt({
                language: langResult.data,
                hinglishScript: scriptResult.data,
                personalDictionary,
              }),
              expectJson: true,
            });
            const parsedTable = parseAndValidateTableJson(llmOutput.cleanedText);
            if (parsedTable.valid) {
              resultType = 'table';
              tableData = parsedTable.table;
              finalContent = tableToMarkdown(parsedTable.table);
              cleanupStatus = 'ok';
            } else {
              // PRD rule: Table data is invalid -> show it as plain text.
              cleanupStatus = 'fallback_invalid';
            }
          } else {
            llmOutput = await activeLlmProvider.cleanup({
              rawTranscript: sttOutput.transcript,
              language: langResult.data,
              hinglishScript: scriptResult.data,
              personalDictionary,
              timeoutMs: config.llmTimeoutMs,
            });
            const check = validateCleanupOutput(sttOutput.transcript, llmOutput.cleanedText);
            if (check.valid) {
              finalContent = check.text;
              cleanupStatus = 'ok';
            } else {
              cleanupStatus = 'fallback_invalid';
            }
          }
        } catch (err) {
          cleanupStatus =
            err instanceof LlmError && err.code === 'LLM_TIMEOUT'
              ? 'fallback_timeout'
              : 'fallback_error';
        }
        llmMs = Math.max(0, Math.round(performance.now() - llmStartMs));
      }
    }

    const backendTotalMs = Math.max(0, Math.round(performance.now() - startedMs));

    const response: DictateResponse = {
      requestId,
      type: resultType,
      content: finalContent,
      table: tableData,
      diagram: diagramData,
      rawTranscript: sttOutput.transcript,
      provider: sttOutput.provider,
      model: sttOutput.model,
      llmProvider: activeLlmProvider?.name,
      llmModel: activeLlmProvider?.model,
      cleanupStatus,
      timings: {
        parseMs,
        sttMs,
        sttAttempts,
        llmMs,
        backendTotalMs,
      },
    };

    logDictate({
      requestId,
      status: 200,
      resultType,
      provider: sttOutput.provider,
      model: sttOutput.model,
      llmProvider: activeLlmProvider?.name,
      llmModel: activeLlmProvider?.model,
      cleanupStatus,
      language: langResult.data,
      audioBytes: audioBytes.byteLength,
      audioDurationMs,
      parseMs,
      sttMs,
      sttAttempts,
      llmMs,
      inTokens: sttOutput.usage?.inputTokens,
      outTokens: sttOutput.usage?.outputTokens,
      thoughtTokens: sttOutput.usage?.thoughtTokens,
      llmInTokens: llmOutput?.usage?.inputTokens,
      llmOutTokens: llmOutput?.usage?.outputTokens,
      llmThoughtTokens: llmOutput?.usage?.thoughtTokens,
      backendTotalMs,
    });

    sendJson(res, 200, response);
  }

  return server;
}
