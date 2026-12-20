import { OpenAICompatibleProvider } from './openai-compatible.ts';
import type { LLMProvider } from './provider.ts';
import { WatsonxProvider } from './watsonx.ts';

/**
 * Pick a model from environment variables.
 *
 *   LLM_PROVIDER=ollama   LLM_MODEL=granite3.3:8b            (default; free, local)
 *   LLM_PROVIDER=watsonx  WATSONX_API_KEY=... WATSONX_PROJECT_ID=... [WATSONX_URL=...] [LLM_MODEL=ibm/granite-3-8b-instruct]
 *   LLM_PROVIDER=openai   OPENAI_API_KEY=...  [LLM_MODEL=gpt-4o-mini]
 *   LLM_PROVIDER=openai-compatible LLM_BASE_URL=... [LLM_API_KEY=...] LLM_MODEL=...
 */
export function providerFromEnv(env = process.env): LLMProvider {
  const kind = env.LLM_PROVIDER ?? 'ollama';
  switch (kind) {
    case 'ollama':
      return new OpenAICompatibleProvider('ollama', env.OLLAMA_URL ?? 'http://127.0.0.1:11434/v1', env.LLM_MODEL ?? 'granite3.3:8b');
    case 'openai':
      if (!env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is not set');
      return new OpenAICompatibleProvider('openai', 'https://api.openai.com/v1', env.LLM_MODEL ?? 'gpt-4o-mini', env.OPENAI_API_KEY);
    case 'openai-compatible':
      if (!env.LLM_BASE_URL || !env.LLM_MODEL) throw new Error('LLM_BASE_URL and LLM_MODEL are required');
      return new OpenAICompatibleProvider('openai-compatible', env.LLM_BASE_URL, env.LLM_MODEL, env.LLM_API_KEY);
    case 'watsonx':
      if (!env.WATSONX_API_KEY || !env.WATSONX_PROJECT_ID) throw new Error('WATSONX_API_KEY and WATSONX_PROJECT_ID are required');
      return new WatsonxProvider(env.WATSONX_API_KEY, env.WATSONX_PROJECT_ID, env.LLM_MODEL ?? 'ibm/granite-3-8b-instruct', env.WATSONX_URL);
    default:
      throw new Error(`unknown LLM_PROVIDER "${kind}"`);
  }
}
