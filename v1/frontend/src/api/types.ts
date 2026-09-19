/**
 * 与后端 /openapi.json 对应的类型契约。
 *
 * 契约来源：v1/backend/src/maixu_agent/domain/{missions,agent,decisioning,conversations,frontend,business_tools}.py
 * 注意：金额、置信度等 Decimal 字段在 JSON 中以字符串出现，前端一律按字符串接收，
 * 只在展示层格式化为文本，不参与二进制浮点运算。
 */

export type MissionSource = "USER" | "MONITOR" | "API";

export type MissionPriority = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type MissionStatus =
  | "PLANNING"
  | "INVESTIGATING"
  | "ACTION_PENDING"
  | "EXECUTING"
  | "VERIFYING"
  | "COMPLETED"
  | "PARTIAL"
  | "FAILED"
  | "CANCELLED";

export type PlanStepType =
  | "QUERY"
  | "CALCULATE"
  | "DECIDE"
  | "APPROVE"
  | "EXECUTE"
  | "VERIFY"
  | "REPORT";

export type QuestionType = "LOOKUP" | "DIAGNOSIS" | "DECISION" | "MONITORING";

export type SolutionRequirement = "NOT_NEEDED" | "OPTIONAL" | "REQUIRED";

export type RiskLevel = "L0" | "L1" | "L2" | "L3";

export type ReviewDecision =
  | "DRAFT_ONLY"
  | "REQUIRE_APPROVAL"
  | "REQUIRE_DUAL_APPROVAL"
  | "DENY";

export type MonitoringRunStatus =
  | "RUNNING"
  | "SUCCEEDED"
  | "SKIPPED_NO_ANOMALIES"
  | "SKIPPED_UNCHANGED"
  | "FAILED";

export interface BusinessConstraint {
  key: string;
  description: string;
  constraint_type: string;
  value?: unknown;
}

export interface SuccessCriterion {
  key: string;
  description: string;
  metric: string;
  operator: "EQ" | "NE" | "GT" | "GTE" | "LT" | "LTE";
  target: unknown;
}

export interface MissionRead {
  mission_id: number;
  mission_no: string;
  source_type: MissionSource;
  source_text: string;
  title: string;
  objective: Record<string, unknown>;
  constraints: BusinessConstraint[];
  success_criteria: SuccessCriterion[];
  priority: MissionPriority;
  mission_status: MissionStatus;
  current_plan_version: number;
  created_at: string;
  updated_at: string;
}

export interface MissionListResponse {
  items: MissionRead[];
  next_cursor: number | null;
}

export interface GoalSpec {
  objective: string;
  question_type: QuestionType;
  solution_requirement: SolutionRequirement;
  solution_reason: string;
  constraints: BusinessConstraint[];
  success_criteria: SuccessCriterion[];
  related_entities: string[];
  ambiguities: string[];
}

export interface AgentPlanStep {
  step_key: string;
  step_type: PlanStepType;
  title: string;
  description: string;
  depends_on: string[];
  tool_name: string | null;
  tool_input: Record<string, unknown> | null;
  expected_output: Record<string, unknown>;
}

export interface AgentPlan {
  summary: string;
  change_reason: string | null;
  steps: AgentPlanStep[];
}

export interface ToolObservation {
  step_key: string;
  tool_name: string;
  invocation_no: string;
  output: Record<string, unknown>;
}

export interface EvidenceValidation {
  passed: boolean;
  evidence_coverage: number;
  supported_claims: number;
  total_claims: number;
  missing_items: string[];
  conflicts: string[];
  stop_reason?: string | null;
}

export interface GroundedFinding {
  domain: string;
  role?: "RESOLUTION" | "FACT" | "RISK" | "SUPPORTING";
  severity: "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  statement: string;
  evidence_numbers: string[];
  recommended_action: string;
}

export interface GroundedAnswer {
  summary: string;
  findings: GroundedFinding[];
  data_gaps: string[];
  next_questions: string[];
}

export type ProposedActionType =
  | "REVIEW_ONLY"
  | "CONTACT_CUSTOMER"
  | "REQUEST_PAYMENT"
  | "PRIORITIZE_EXPIRING_STOCK"
  | "CUSTOMER_NOTIFICATION_DRAFT"
  | "QUALITY_REINSPECTION_DRAFT"
  | "PRODUCTION_PLAN_DRAFT"
  | "PARTIAL_FULFILLMENT_DRAFT"
  | "WAREHOUSE_TRANSFER_DRAFT"
  | "INVENTORY_HOLD_DRAFT";

export interface ProposedAction {
  action_type: ProposedActionType;
  title: string;
  description: string;
  expected_effect: string;
  owner_role?: string | null;
  time_window?: string | null;
  completion_criteria?: string | null;
  evidence_numbers: string[];
}

export interface CandidateSolution {
  solution_key: string;
  title: string;
  summary: string;
  actions: ProposedAction[];
  advantages: string[];
  tradeoffs: string[];
}

export interface SolutionPortfolio {
  candidates: CandidateSolution[];
  recommended_solution_key: string;
  recommendation_reason: string;
}

export interface SolutionRiskAssessment {
  solution_key: string;
  risk_level: RiskLevel;
  risk_score: string;
  financial_impact_score: string;
  irreversibility_score: string;
  permission_sensitivity_score: string;
  data_confidence: string;
  decision: ReviewDecision;
  matched_rules: string[];
  decision_reason: string;
}

export interface AgentInvestigationResult {
  mission_no: string;
  run_status: string;
  agent_mode: string;
  provider_name: string;
  model_name: string;
  plan_version: number;
  goal_spec: GoalSpec;
  plan: AgentPlan;
  observations: ToolObservation[];
  validation: EvidenceValidation;
  answer: GroundedAnswer;
  solution_portfolio: SolutionPortfolio | null;
  risk_assessments: SolutionRiskAssessment[];
  /** 模型方案不可用时记录原因；此时可能附带确定性的只读备选方案 */
  solution_portfolio_error?: string | null;
}

export interface AgentRunView {
  agent_run_id: number;
  run_status: string;
  provider_name: string;
  model_name: string;
  model_call_count: number;
  input_tokens: number;
  output_tokens: number;
  model_latency_ms: number;
  estimated_cost: string | null;
  error_message: string | null;
  started_at: string;
  completed_at: string | null;
  result: AgentInvestigationResult | null;
}

export interface MissionResultResponse {
  mission: MissionRead;
  latest_run: AgentRunView | null;
}

export interface TimelineEvent {
  event_id: string;
  event_type:
    | "MISSION_CREATED"
    | "AGENT_RUN"
    | "PLAN_CREATED"
    | "PLAN_STEP"
    | "TOOL_INVOCATION"
    | "POLICY_DECISION"
    | "ARTIFACT_CREATED"
    | string;
  title: string;
  status: string | null;
  occurred_at: string;
  details: Record<string, unknown>;
}

export interface MissionTimelineResponse {
  mission_no: string;
  events: TimelineEvent[];
}

export interface EvidenceView {
  evidence_no: string;
  evidence_type: string;
  tool_name: string;
  source_system: string;
  source_reference: string;
  observed_at: string;
  confidence: string;
  evidence_payload: Record<string, unknown>;
  evidence_hash: string;
}

export interface MissionEvidenceResponse {
  mission_no: string;
  items: EvidenceView[];
}

export interface AsyncAssistantAccepted {
  session_id: string;
  turn_no: number;
  mission_no: string;
  mission_status: string;
  status_url: string;
  result_url: string;
  timeline_url: string;
}

export interface AssistantAskRequest {
  question: string;
  session_id?: string | null;
}

export interface ConversationMessage {
  message_id: number;
  turn_no: number;
  role: string;
  content: string;
  mission_no: string | null;
  evidence_refs: string[];
  created_at: string;
}

export interface ConversationSession {
  session_id: string;
  title: string;
  status: string;
  turn_count: number;
  created_at: string;
  updated_at: string;
  messages: ConversationMessage[];
}

export interface ConversationSessionSummary {
  session_id: string;
  title: string;
  status: string;
  turn_count: number;
  created_at: string;
  updated_at: string;
}

export interface ConversationListResponse {
  items: ConversationSessionSummary[];
  next_cursor: number | null;
}

export interface MonitoringJobConfig {
  job_key: string;
  enabled: boolean;
  interval_minutes: number;
  lookback_days: number;
  last_run_at: string | null;
  next_run_at: string | null;
  last_status: string | null;
  last_mission_no: string | null;
  last_anomaly_fingerprint: string | null;
  last_anomaly_count: number;
  consecutive_skips: number;
  last_error: string | null;
}

export interface MonitoringJobUpdate {
  enabled: boolean;
  interval_minutes: number;
  lookback_days: number;
}

export interface MonitoringRunResult {
  status: MonitoringRunStatus;
  mission_no: string | null;
  anomaly_count: number;
  agent_triggered: boolean;
  anomaly_fingerprint: string;
  /** 巡查失败时的可读原因（例如模型余额不足） */
  error_message?: string | null;
}

export interface MonitoringRunRecord extends MonitoringRunResult {
  monitoring_run_id: number;
  job_key: string;
  started_at: string;
  completed_at: string | null;
  error_message: string | null;
}

export interface ModelUsageRun {
  agent_run_id: number;
  mission_no: string;
  model_provider: string;
  model_name: string;
  run_status: string;
  model_call_count: number;
  input_tokens: number;
  output_tokens: number;
  model_latency_ms: number;
  estimated_cost: string | null;
  started_at: string;
  completed_at: string | null;
}

export interface ModelUsageSummary {
  total_runs: number;
  succeeded_runs: number;
  total_model_calls: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_model_latency_ms: number;
  average_model_latency_ms: string;
  total_estimated_cost: string | null;
  recent_runs: ModelUsageRun[];
}

export interface DashboardSummary {
  total_missions: number;
  mission_status_counts: Record<string, number>;
  active_conversations: number;
  open_anomalies: number;
  latest_mission: MissionRead | null;
  monitoring: MonitoringJobConfig;
  model_usage: ModelUsageSummary;
}

/** GET /api/v1/metrics/agent-quality —— Agent 质量评测汇总 */
export interface AgentQualitySummary {
  evaluated_runs: number;
  task_success_rate: number;
  evidence_coverage_rate: number;
  plan_alignment_rate: number;
  fallback_rate: number;
  average_latency_ms: number;
  average_token_count: number;
}

/** GET /api/v1/dashboard/charts —— 经营看板图表数据 */
export interface DashboardCharts {
  /** 全部数据按模拟业务日期计算，沙盒推进日期后口径同步变化 */
  simulation_date: string | null;
  totals: {
    open_orders: number;
    at_risk_lines: number;
    inventory_total: number;
    low_stock_items: number;
  };
  orders: {
    order_no: string;
    customer_name: string;
    delivery_date: string;
    order_status: string;
    open_qty: number;
    available_qty: number;
    shortage_qty: number;
  }[];
  warehouses: {
    warehouse_name: string;
    on_hand_qty: number;
    expiring_30d_qty: number;
    lot_count: number;
  }[];
  expiry_buckets: { bucket: string; lot_count: number; qty: number }[];
  low_stock: {
    item_name: string;
    item_type: string;
    on_hand_qty: number;
    safety_stock_qty: number;
  }[];
  categories: { item_type: string; item_count: number; on_hand_qty: number }[];
}

export interface ToolCapability {
  name: string;
  purpose: string;
  input_schema: Record<string, string>;
}

export interface SystemCapabilities {
  api_version: string;
  agent_mode: "FIXTURE" | "LLM";
  provider_name: string;
  model_name: string;
  tools: ToolCapability[];
}

export interface ApiErrorResponse {
  error_code: string;
  message: string;
  retryable: boolean;
  mission_no: string | null;
  details?: unknown;
}

export interface DemoSandboxState {
  sandbox_key: string;
  enabled: boolean;
  simulation_date: string;
  baseline_date: string;
  scenario_seed: number;
  last_advanced_at: string | null;
}

export interface DemoAdvanceResult {
  advance_run_id: number;
  from_date: string;
  to_date: string;
  days_advanced: number;
  generated_counts: Record<string, number>;
  anomaly_fingerprint_before: string | null;
  anomaly_fingerprint_after: string | null;
  monitoring_triggered: boolean;
  monitoring_status: string | null;
  mission_no: string | null;
  /** 巡查失败不影响日期推进；这里带出可读原因 */
  monitoring_error: string | null;
}

export interface DemoResetResult {
  simulation_date: string;
  deleted_records: Record<string, number>;
}

export type DemoActionStatus =
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "EXECUTED"
  | "VERIFIED"
  | "VERIFICATION_FAILED"
  | "REJECTED";

export interface DemoActionApproval {
  approval_id: number;
  approver_employee_code: string;
  approver_name: string;
  approver_role: string;
  approver_department: string;
  decision: "APPROVED" | "REJECTED";
  comments: string | null;
  decided_at: string;
}

export interface DemoActionRun {
  action_id: number;
  action_no: string;
  mission_no: string;
  action_type: ProposedActionType;
  action_title: string;
  target_type: string;
  target_reference: string;
  evidence_numbers: string[];
  risk_level: RiskLevel;
  review_decision: ReviewDecision;
  required_approvals: number;
  approval_count: number;
  action_status: DemoActionStatus;
  before_snapshot: Record<string, unknown> | null;
  after_snapshot: Record<string, unknown> | null;
  verification_snapshot: Record<string, unknown> | null;
  execute_idempotency_key: string | null;
  created_at: string;
  updated_at: string;
  executed_at: string | null;
  verified_at: string | null;
  approvals: DemoActionApproval[];
}

export interface DemoActionListResponse {
  mission_no: string;
  items: DemoActionRun[];
}

export interface DemoActionCreateRequest {
  solution_key: string;
  action_index: number;
  production_batch_no: string;
}

export interface AgentQualitySummary {
  evaluated_runs: number;
  task_success_rate: number;
  evidence_coverage_rate: number;
  plan_alignment_rate: number;
  fallback_rate: number;
  average_latency_ms: number;
  average_token_count: number;
}

/** 后端视为运行中的任务状态；其余为终态。 */
export const RUNNING_STATUSES: MissionStatus[] = [
  "PLANNING",
  "INVESTIGATING",
  "EXECUTING",
  "VERIFYING",
];

export function isRunningStatus(status: string | null | undefined): boolean {
  return !!status && (RUNNING_STATUSES as string[]).includes(status);
}
