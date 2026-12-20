import type { AgentStep, Alert, Diagnosis, IncidentRecord, Remediation } from '@autopilot/common';
import type { ToolContext } from '../tools.ts';

export interface Investigation {
  diagnosis: Diagnosis;
  proposal: Remediation;
  usage?: { promptTokens: number; completionTokens: number; llmCalls: number };
}

export interface IncidentAgent {
  readonly kind: 'llm' | 'baseline';
  readonly model?: string;
  investigate(alert: Alert, ctx: ToolContext, onStep: (s: AgentStep) => void): Promise<Investigation>;
  writePostmortem(incident: IncidentRecord): Promise<string>;
}
