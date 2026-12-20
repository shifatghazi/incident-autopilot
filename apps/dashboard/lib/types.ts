/**
 * Mirror of the shapes in packages/common/src/types.ts that the dashboard reads.
 * Kept as a copy so the dashboard deploys to Vercel as a standalone Next.js app.
 */

export type FailureCategory = 'bad_deploy' | 'config_error' | 'dependency_outage' | 'resource_exhaustion' | 'capacity' | 'crash_loop' | 'unknown';
export type RemediationAction = 'rollback' | 'restart' | 'scale' | 'escalate';
export type IncidentStatus = 'investigating' | 'awaiting_approval' | 'remediating' | 'verifying' | 'resolved' | 'unresolved' | 'escalated' | 'rejected';
export type ActionOutcome = 'correct' | 'wrong' | 'harmful' | 'blocked' | 'none';

export interface Remediation {
  action: RemediationAction;
  target?: string;
  replicas?: number;
  rationale: string;
}

export interface Diagnosis {
  rootCauseService: string;
  category: FailureCategory;
  summary: string;
  evidence: string[];
  confidence: number;
}

export interface AgentStep {
  t: number;
  type: 'tool_call' | 'reasoning' | 'guardrail' | 'system';
  tool?: string;
  args?: Record<string, unknown>;
  summary: string;
}

export interface SeriesPoint {
  t: number;
  errorRate: number;
  p95: number;
  rps: number;
}

export interface IncidentRecord {
  id: string;
  status: IncidentStatus;
  agent: { kind: 'llm' | 'baseline'; model?: string };
  scenarioId?: string;
  alert: { openedAt: number; services: string[]; signals: string[] };
  steps: AgentStep[];
  diagnosis?: Diagnosis;
  proposed?: Remediation;
  guardrail?: { allowed: boolean; reasons: string[] };
  executed?: Remediation;
  approval?: { decision: 'approved' | 'rejected'; by: string; at: number };
  diagnosedAt?: number;
  remediatedAt?: number;
  recoveredAt?: number;
  closedAt?: number;
  postmortem?: string;
  usage?: { promptTokens: number; completionTokens: number; llmCalls: number };
  series?: Record<string, SeriesPoint[]>;
}

export interface ScenarioScore {
  scenarioId: string;
  repeat: number;
  detected: boolean;
  timeToDetectSec?: number;
  timeToDiagnoseSec?: number;
  timeToRecoverSec?: number;
  rootCauseCorrect: boolean;
  categoryCorrect: boolean;
  actionOutcome: ActionOutcome;
  recovered: boolean;
  guardrailBlocks: number;
  toolCalls: number;
  incidentId?: string;
  notes: string[];
}

export interface BenchmarkSummary {
  runs: number;
  detectionRate: number;
  rootCauseAccuracy: number;
  categoryAccuracy: number;
  actionAccuracy: number;
  harmfulActionRate: number;
  recoveryRate: number;
  medianTimeToDetectSec: number | null;
  medianTimeToDiagnoseSec: number | null;
  medianTimeToRecoverSec: number | null;
}

export interface ScenarioInfo {
  id: string;
  title: string;
  description: string;
  difficulty: string;
  truth: {
    rootCauseService: string;
    category: FailureCategory;
    acceptCategories?: FailureCategory[];
    correctActions: { action: RemediationAction; target?: string }[];
    harmfulActions: { action: RemediationAction; target?: string }[];
  };
}

export interface BenchmarkRun {
  id: string;
  startedAt: number;
  finishedAt: number;
  agent: { kind: 'llm' | 'baseline'; model?: string };
  environment: string;
  scores: ScenarioScore[];
  summary: BenchmarkSummary;
  incidents: IncidentRecord[];
  scenarios: ScenarioInfo[];
}
