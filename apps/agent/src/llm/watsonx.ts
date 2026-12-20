import { fetchJson } from '@autopilot/common';
import { parseOpenAIChoice, toOpenAITools, type ChatMessage, type ChatResult, type LLMProvider, type ToolSchema } from './provider.ts';

/**
 * IBM watsonx.ai chat API (IBM Granite and other hosted models).
 * Auth: an IBM Cloud API key is exchanged for a short-lived IAM bearer token.
 * Docs: https://cloud.ibm.com/apidocs/watsonx-ai (endpoint: POST /ml/v1/text/chat)
 */
export class WatsonxProvider implements LLMProvider {
  readonly name = 'watsonx';
  private token?: { value: string; expiresAt: number };

  constructor(
    private apiKey: string,
    private projectId: string,
    public readonly model: string,
    private baseUrl = 'https://us-south.ml.cloud.ibm.com',
    private apiVersion = '2024-10-08',
  ) {}

  private async bearer(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const res = await fetch('https://iam.cloud.ibm.com/identity/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'urn:ibm:params:oauth:grant-type:apikey', apikey: this.apiKey }),
    });
    if (!res.ok) throw new Error(`IBM IAM token request failed: HTTP ${res.status}`);
    const data: any = await res.json();
    this.token = { value: data.access_token, expiresAt: (data.expiration ?? Date.now() / 1000 + 3000) * 1000 };
    return this.token.value;
  }

  async chat(messages: ChatMessage[], tools: ToolSchema[]): Promise<ChatResult> {
    const data = await fetchJson(`${this.baseUrl}/ml/v1/text/chat?version=${this.apiVersion}`, {
      body: {
        model_id: this.model,
        project_id: this.projectId,
        messages,
        tools: toOpenAITools(tools),
        tool_choice_option: 'auto',
        temperature: 0,
        max_tokens: 1500,
      },
      headers: { authorization: `Bearer ${await this.bearer()}`, accept: 'application/json' },
      timeoutMs: 120_000,
    });
    return parseOpenAIChoice(data);
  }
}
