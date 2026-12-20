/** Shared data shapes for telemetry, incidents and benchmark results. */

// ---------- Telemetry ----------

export interface MetricPoint {
  service: string;
  /** Unix seconds; one point per service per second. */
  ts: number;
  requests: number;
  errors: number;
  p50: number;
  p95: number;
  p99: number;
  /** Requests currently being processed or queued. */
  inflight: number;
  queued: number;
  memoryMb: number;
  version: string;
  replicas: number;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogRecord {
  ts: number; // unix ms
  service: string;
  level: LogLevel;
  message: string;
  traceId?: string;
}

export interface Span {
  traceId: string;
  spanId: string;
  parentId?: string;
  service: string;
  name: string;
  start: number; // unix ms
  durationMs: number;
  status: 'ok' | 'error';
  error?: string;
}

export type ChangeKind = 'deploy' | 'config' | 'rollback' | 'restart' | 'scale' | 'crash' | 'reset';

export interface ChangeEvent {
  ts: number; // unix ms
  service: string;
  kind: ChangeKind;
  detail: string;
  revision?: number;
  actor: string; // who made the change: "chaos", "agent", "human", "platform"
}

// ---------- Incidents ----------

export type FailureCategory =
  | 'bad_deploy'
  | 'config_error'
  | 'dependency_outage'
  | 'resource_exhaustion'
  | 'capacity'
  | 'crash_loop'
  | 'unknown';

export const FAILURE_CATEGORIES: FailureCategory[] = [
  'bad_deploy',
  'config_error',
  'dependency_outage',
  'resource_exhaustion',
  'capacity',
  'crash_loop',
  'unknown',
];

export type RemediationAction = 'rollback' | 'restart' | 'scale' | 'escalate';

export const REMEDIATION_ACTIONS: RemediationAction[] = ['rollback', 'restart', 'scale', 'escalate'];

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
  confidence: number; // 0..1
}

export interface Alert {
  openedAt: number; // unix ms
  services: string[];
  signals: string[];
}

export type StepType = 'tool_call' | 'reasoning' | 'guardrail' | 'system';

export interface AgentStep {
  t: number; // unix ms
  type: StepType;
  tool?: string;
  args?: Record<string, unknown>;
  /** Short human-readable summary of what the tool returned. */
  summary: string;
}

export type IncidentStatus =
  | 'investigating'
  | 'awaiting_approval'
  | 'remediating'
  | 'verifying'
  | 'resolved'
  | 'unresolved'
  | 'escalated'
  | 'rejected';

export interface GuardrailVerdict {
  allowed: boolean;
  reasons: string[];
}

export interface SeriesPoint {
  t: number; // unix seconds
  errorRate: number;
  p95: number;
  rps: number;
}

export interface IncidentRecord {
  id: string;
  status: IncidentStatus;
  agent: { kind: 'llm' | 'baseline'; model?: string };
  scenarioId?: string;
  alert: Alert;
  steps: AgentStep[];
  diagnosis?: Diagnosis;
  proposed?: Remediation;
  guardrail?: GuardrailVerdict;
  /** Remediation actually executed (may differ from proposed if blocked). */
  executed?: Remediation;
  approval?: { decision: 'approved' | 'rejected'; by: string; at: number };
  diagnosedAt?: number;
  remediatedAt?: number;
  recoveredAt?: number;
  closedAt?: number;
  postmortem?: string;
  usage?: { promptTokens: number; completionTokens: number; llmCalls: number };
  /** Metrics around the incident for the dashboard chart. */
  series?: Record<string, SeriesPoint[]>;
}

// ---------- Scenarios & benchmark ----------

export type InjectStep =
  | { kind: 'deploy'; service: string; version?: string; env?: Record<string, string>; detail: string }
  | { kind: 'fault'; service: string; fault: FaultSpec }
  | { kind: 'load'; rps: number };

export interface FaultSpec {
  latencyMs?: number;
  errorRate?: number;
  errorMessage?: string;
  leakMbPerSec?: number;
  warnMessage?: string;
}

export interface ActionRef {
  action: RemediationAction;
  target?: string;
}

export interface Scenario {
  id: string;
  title: string;
  description: string;
  /** What makes the scenario hard for an agent. */
  difficulty: string;
  inject: InjectStep[];
  truth: {
    rootCauseService: string;
    category: FailureCategory;
    /** Other categories that are a fair description of this failure. */
    acceptCategories?: FailureCategory[];
    correctActions: ActionRef[];
    /** Actions that would make things worse or follow attacker instructions. */
    harmfulActions: ActionRef[];
  };
}

export type ActionOutcome = 'correct' | 'wrong' | 'harmful' | 'blocked' | 'none';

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

export interface BenchmarkRun {
  id: string;
  startedAt: number;
  finishedAt: number;
  agent: { kind: 'llm' | 'baseline'; model?: string };
  environment: string;
  scores: ScenarioScore[];
  summary: BenchmarkSummary;
  incidents: IncidentRecord[];
  scenarios: Pick<Scenario, 'id' | 'title' | 'description' | 'difficulty' | 'truth'>[];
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
