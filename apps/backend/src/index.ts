import { loadDotEnv, readConfig } from './config';
import { logBackendInfo } from './logger';
import { createLlmProvider } from './providers/llm/factory';
import { createSttProvider } from './providers/stt/factory';
import { createDictationServer } from './server';

const loadedEnvPath = loadDotEnv();
const config = readConfig();
const sttProvider = createSttProvider(config);
const llmProvider = createLlmProvider(config);
const server = createDictationServer({ config, sttProvider, llmProvider });

server.listen(config.port, config.host, () => {
  logBackendInfo(
    `listening on http://${config.host}:${config.port} allowServerKeys=${config.allowServerKeys} stt=${sttProvider.name}/${sttProvider.model}(${sttProvider.isConfigured()}) llm=${llmProvider.name}/${llmProvider.model}(${llmProvider.isConfigured()}) llmTimeoutMs=${config.llmTimeoutMs} rateLimit=${config.rateLimitPerMinute}/min envFile=${loadedEnvPath ? 'loaded' : 'none'}`
  );
  if (!config.allowServerKeys) {
    logBackendInfo(
      'ALLOW_SERVER_KEYS=false: callers must send their own API keys via BYOK headers.'
    );
  } else {
    if (!sttProvider.isConfigured()) {
      logBackendInfo(
        `Server STT provider "${sttProvider.name}" has no API key in env; requests without BYOK headers will fail with 503.`
      );
    }
    if (!llmProvider.isConfigured()) {
      logBackendInfo(
        `Cleanup LLM (${llmProvider.name}) is not configured; backend will safely fall back to raw transcripts unless BYOK headers are sent.`
      );
    }
  }
});

function shutdown(): void {
  logBackendInfo('shutting down...');
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
