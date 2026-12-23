/**
 * Minimal structured logger for backend metrics and diagnostics.
 * Security rule: NEVER pass audio buffers, raw transcripts, cleaned text,
 * personal dictionaries, or API keys to these functions.
 */
export interface DictateLogFields {
  requestId: string;
  status: number;
  resultType?: string;
  provider?: string;
  model?: string;
  llmProvider?: string;
  llmModel?: string;
  cleanupStatus?: string;
  audioBytes?: number;
  audioDurationMs?: number;
  language?: string;
  parseMs?: number;
  sttMs?: number;
  sttAttempts?: number;
  llmMs?: number;
  inTokens?: number;
  outTokens?: number;
  thoughtTokens?: number;
  llmInTokens?: number;
  llmOutTokens?: number;
  llmThoughtTokens?: number;
  backendTotalMs: number;
  errorCode?: string;
  upstreamStatus?: number;
}

export function logDictate(fields: DictateLogFields): void {
  const parts = [
    `[dictate]`,
    `req=${fields.requestId}`,
    `status=${fields.status}`,
  ];
  if (fields.resultType) parts.push(`type=${fields.resultType}`);
  if (fields.provider) parts.push(`stt=${fields.provider}/${fields.model ?? '?'}`);
  if (fields.llmProvider) parts.push(`llm=${fields.llmProvider}/${fields.llmModel ?? '?'}`);
  if (fields.cleanupStatus) parts.push(`cleanup=${fields.cleanupStatus}`);
  if (fields.language) parts.push(`lang=${fields.language}`);
  if (fields.audioBytes !== undefined) parts.push(`bytes=${fields.audioBytes}`);
  if (fields.audioDurationMs !== undefined) parts.push(`audioMs=${fields.audioDurationMs}`);
  if (fields.parseMs !== undefined) parts.push(`parseMs=${fields.parseMs}`);
  if (fields.sttMs !== undefined) parts.push(`sttMs=${fields.sttMs}`);
  if (fields.sttAttempts !== undefined) parts.push(`sttAttempts=${fields.sttAttempts}`);
  if (fields.llmMs !== undefined) parts.push(`llmMs=${fields.llmMs}`);
  if (fields.inTokens !== undefined) parts.push(`sttInTok=${fields.inTokens}`);
  if (fields.outTokens !== undefined) parts.push(`sttOutTok=${fields.outTokens}`);
  if (fields.thoughtTokens !== undefined) parts.push(`sttThoughtTok=${fields.thoughtTokens}`);
  if (fields.llmInTokens !== undefined) parts.push(`llmInTok=${fields.llmInTokens}`);
  if (fields.llmOutTokens !== undefined) parts.push(`llmOutTok=${fields.llmOutTokens}`);
  if (fields.llmThoughtTokens !== undefined) parts.push(`llmThoughtTok=${fields.llmThoughtTokens}`);
  parts.push(`totalMs=${fields.backendTotalMs}`);
  if (fields.errorCode) parts.push(`error=${fields.errorCode}`);
  if (fields.upstreamStatus !== undefined) parts.push(`upstream=${fields.upstreamStatus}`);
  console.info(parts.join(' '));
}

export function logBackendInfo(message: string): void {
  console.info(`[backend] ${message}`);
}

export function logBackendError(message: string): void {
  console.error(`[backend] ${message}`);
}
