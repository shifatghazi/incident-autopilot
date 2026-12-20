/**
 * Model-agnostic chat interface with tool calling. Messages use the
 * OpenAI chat format, which Ollama, watsonx.ai and most providers accept.
 */

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ToolSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatResult {
  content: string | null;
  toolCalls: ToolCall[];
  usage: { promptTokens: number; completionTokens: number };
}

export interface LLMProvider {
  readonly name: string;
  readonly model: string;
  chat(messages: ChatMessage[], tools: ToolSchema[]): Promise<ChatResult>;
}

/** Some smaller models print a tool call as JSON text instead of using the tool API. Recover it. */
export function parseToolCallFromText(content: string | null, knownTools: string[]): ToolCall | undefined {
  if (!content) return undefined;
  const match = content.match(/\{[\s\S]*\}/);
  if (!match) return undefined;
  try {
    const obj = JSON.parse(match[0]);
    const name = obj.name ?? obj.tool ?? obj.function?.name;
    const args = obj.arguments ?? obj.parameters ?? obj.function?.arguments ?? {};
    if (typeof name === 'string' && knownTools.includes(name)) {
      return { id: `text_${Date.now()}`, name, arguments: typeof args === 'string' ? JSON.parse(args) : args };
    }
  } catch {
    /* not JSON */
  }
  return undefined;
}

export function toOpenAITools(tools: ToolSchema[]) {
  return tools.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.parameters } }));
}

export function parseOpenAIChoice(data: any): ChatResult {
  const msg = data?.choices?.[0]?.message ?? {};
  const toolCalls: ToolCall[] = (msg.tool_calls ?? []).map((tc: any, i: number) => {
    let args: Record<string, unknown> = {};
    try {
      args = typeof tc.function?.arguments === 'string' ? JSON.parse(tc.function.arguments || '{}') : (tc.function?.arguments ?? {});
    } catch {
      args = {};
    }
    return { id: tc.id ?? `call_${i}_${Date.now()}`, name: tc.function?.name, arguments: args };
  });
  return {
    content: msg.content ?? null,
    toolCalls,
    usage: { promptTokens: data?.usage?.prompt_tokens ?? 0, completionTokens: data?.usage?.completion_tokens ?? 0 },
  };
}
