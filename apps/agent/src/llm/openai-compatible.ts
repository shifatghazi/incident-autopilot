import { fetchJson } from '@autopilot/common';
import { parseOpenAIChoice, toOpenAITools, type ChatMessage, type ChatResult, type LLMProvider, type ToolSchema } from './provider.ts';

/**
 * Any OpenAI-compatible /chat/completions endpoint: Ollama (local, free),
 * OpenAI, Groq, Together, vLLM, LM Studio...
 */
export class OpenAICompatibleProvider implements LLMProvider {
  constructor(
    public readonly name: string,
    private baseUrl: string,
    public readonly model: string,
    private apiKey?: string,
    private timeoutMs = 180_000,
  ) {}

  async chat(messages: ChatMessage[], tools: ToolSchema[]): Promise<ChatResult> {
    const data = await fetchJson(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      body: { model: this.model, messages, tools: toOpenAITools(tools), tool_choice: 'auto', temperature: 0 },
      headers: this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {},
      timeoutMs: this.timeoutMs,
    });
    return parseOpenAIChoice(data);
  }
}
