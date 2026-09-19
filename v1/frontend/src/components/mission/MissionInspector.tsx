import { useEffect, useState } from "react";

import { api } from "@/api/client";
import type {
  AgentInvestigationResult,
  DemoActionRun,
  MissionTimelineResponse,
} from "@/api/types";
import { EmptyState, LoadingRows, ToneChip } from "@/components/ui/Card";
import { useAsyncData, useChannel } from "@/hooks/useChannel";
import { BusinessAnswerText } from "./BusinessAnswerText";
import { TimelineStream } from "./TimelineStream";
import {
  ACTION_TYPE_LABEL,
  DECISION_LABEL,
  DOMAIN_LABEL,
  RISK_META,
  STEP_TYPE_LABEL,
  TOOL_LABEL,
  formatDecimal,
  formatDuration,
  formatNumber,
  formatPercent,
  presentFinding,
} from "@/lib/format";

type TabKey = "plan" | "findings" | "solutions" | "risk" | "execution" | "timeline";

const QUESTION_TYPE_LABEL = {
  LOOKUP: "事实查证",
  DIAGNOSIS: "风险诊断",
  DECISION: "经营决策",
  MONITORING: "主动巡查",
} as const;

const SOLUTION_REQUIREMENT_LABEL = {
  NOT_NEEDED: "不需要完整方案",
  OPTIONAL: "未要求完整方案",
  REQUIRED: "需要完整方案",
} as const;

function buildTabs(
  result: AgentInvestigationResult | null,
  showExecution: boolean,
): { key: TabKey; label: string }[] {
  const questionType = result?.goal_spec.question_type;
  const planLabel =
    questionType === "LOOKUP"
      ? "查证过程"
      : questionType === "DIAGNOSIS"
        ? "分析过程"
        : questionType === "MONITORING"
          ? "巡查过程"
          : "调查计划";
  const findingLabel =
    questionType === "LOOKUP"
      ? "查证结果"
      : questionType === "DIAGNOSIS"
        ? "诊断依据"
        : questionType === "MONITORING"
          ? "巡查发现"
          : "证据发现";
  const requirement = result?.goal_spec.solution_requirement;
  const solutionLabel =
    requirement === "NOT_NEEDED"
      ? "处理方案 · 不需要"
      : requirement === "OPTIONAL"
        ? "处理方案 · 未生成"
        : "处理方案";
  const riskLabel = requirement === "REQUIRED" ? "风险审批" : "风险审批 · 不适用";
  const tabs: { key: TabKey; label: string }[] = [
    { key: "plan", label: planLabel },
    { key: "findings", label: findingLabel },
    { key: "solutions", label: solutionLabel },
    { key: "risk", label: riskLabel },
  ];
  if (showExecution) tabs.push({ key: "execution", label: "执行闭环" });
  tabs.push({ key: "timeline", label: "审计时间线" });
  return tabs;
}

export function MissionInspector({
  result,
  timeline,
  loading,
  defaultTab = "plan",
  onOpenEvidence,
}: {
  result: AgentInvestigationResult | null;
  timeline: MissionTimelineResponse | null;
  loading?: boolean;
  defaultTab?: TabKey;
  onOpenEvidence?: (evidenceNo?: string) => void;
}) {
  const [tab, setTab] = useState<TabKey>(defaultTab);
  const channel = useChannel();
  const showExecution = channel.channel === "sandbox";
  const actions = useAsyncData(
    () =>
      result
        ? api.demoActions(result.mission_no)
        : Promise.resolve({ mission_no: "", items: [] }),
    [result?.mission_no, channel.channel],
    { enabled: showExecution && Boolean(result) },
  );
  const tabs = buildTabs(result, showExecution);

  useEffect(() => {
    setTab(defaultTab);
  }, [defaultTab]);

  useEffect(() => {
    if (!showExecution && tab === "execution") setTab("plan");
  }, [showExecution, tab]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative flex shrink-0 gap-1 overflow-x-auto border-b border-line px-3 pt-3">
        {tabs.map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`relative whitespace-nowrap rounded-lg px-3 py-2 text-xs transition-colors duration-300 ${
                active ? "text-ink" : "text-muted hover:text-ink"
              }`}
            >
              {item.label}
              {active ? (
                <span
                      className="absolute inset-x-2 -bottom-[1px] h-[2px] rounded-full bg-accent"
                />
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
                  <div
            key={tab}
          >
            {tab === "timeline" ? (
              <TimelineStream
                events={timeline?.events ?? []}
                onOpenEvidence={onOpenEvidence}
              />
            ) : tab === "plan" && !result && timeline?.events.length ? (
              <LivePlanView timeline={timeline} />
            ) : loading && !result ? (
              <LoadingRows rows={4} />
            ) : !result ? (
              <EmptyState
                title={tab === "plan" ? "正在制定调查计划" : "这一阶段尚未开始"}
                description={
                  tab === "plan"
                    ? "计划生成后会立即显示并持续保留。"
                    : "调查取得证据后，这里会显示对应内容。"
                }
              />
            ) : tab === "plan" ? (
              <PlanView result={result} />
            ) : tab === "findings" ? (
              <FindingsView result={result} onOpenEvidence={onOpenEvidence} />
            ) : tab === "solutions" ? (
              <SolutionsView result={result} onOpenEvidence={onOpenEvidence} />
            ) : tab === "execution" ? (
              <DemoExecutionView
                result={result}
                actions={actions.data?.items ?? []}
                loading={actions.loading}
                loadError={actions.error}
                reload={actions.reload}
              />
            ) : (
              <RiskView result={result} />
            )}
          </div>
      </div>
    </div>
  );
}

const DEMO_ACTION_STATUS_LABEL: Record<string, string> = {
  PENDING_APPROVAL: "等待审批",
  APPROVED: "审批通过",
  EXECUTED: "已执行，待复验",
  VERIFIED: "复验通过",
  VERIFICATION_FAILED: "复验未通过",
  REJECTED: "已拒绝",
};

function findProductionBatch(result: AgentInvestigationResult): string {
  const related = result.goal_spec.related_entities.find((item) => /^B-[A-Z0-9-]+$/i.test(item));
  if (related) return related;
  for (const observation of result.observations) {
    const records = (observation.output.records ?? observation.output.lines) as
      | Record<string, unknown>[]
      | undefined;
    for (const record of records ?? []) {
      const value = record.production_batch_no;
      if (typeof value === "string" && value) return value;
    }
  }
  return "";
}

function DemoExecutionView({
  result,
  actions,
  loading,
  loadError,
  reload,
}: {
  result: AgentInvestigationResult;
  actions: DemoActionRun[];
  loading: boolean;
  loadError: Error | null;
  reload: () => void;
}) {
  const [batchNo, setBatchNo] = useState(() => findProductionBatch(result));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const executable = (result.solution_portfolio?.candidates ?? []).flatMap((candidate) =>
    candidate.actions.flatMap((action, actionIndex) =>
      action.action_type === "INVENTORY_HOLD_DRAFT" ||
      action.action_type === "QUALITY_REINSPECTION_DRAFT"
        ? [{ candidate, action, actionIndex }]
        : [],
    ),
  );

  useEffect(() => {
    setBatchNo(findProductionBatch(result));
  }, [result]);

  const mutate = async (key: string, operation: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await operation();
      reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  if (loading && !actions.length) return <LoadingRows rows={4} />;
  if (loadError) {
    return <EmptyState title="执行闭环暂不可用" description={loadError.message} />;
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-accent-line/25 bg-accent/[0.05] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-ink">演示沙盒执行</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              真实连接保持只读；这里用于验收风险判级、人工审批、幂等执行和数据库结果复验。
            </p>
          </div>
          <ToneChip label="仅演示数据" tone="warn" />
        </div>
      </div>

      {!actions.length ? (
        executable.length ? (
          <div className="space-y-3">
            <label className="block text-xs text-muted">
              目标生产批次
              <input
                value={batchNo}
                onChange={(event) => setBatchNo(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-line bg-canvas-alt px-3 py-2 text-sm text-ink outline-none focus:border-accent-line"
                placeholder="例如 B-DAN-20260820-A"
              />
            </label>
            {executable.map(({ candidate, action, actionIndex }) => (
              <div
                key={`${candidate.solution_key}:${actionIndex}`}
                className="rounded-xl border border-line bg-surface-sunken p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-ink">{action.title}</div>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{action.description}</p>
                  </div>
                  <ToneChip label={ACTION_TYPE_LABEL[action.action_type] ?? action.action_type} tone="risk" />
                </div>
                <button
                  type="button"
                  disabled={!batchNo.trim() || busy !== null}
                  onClick={() =>
                    void mutate(`create:${actionIndex}`, () =>
                      api.createDemoAction(result.mission_no, {
                        solution_key: candidate.solution_key,
                        action_index: actionIndex,
                        production_batch_no: batchNo.trim(),
                      }),
                    )
                  }
                  className="btn-primary mt-3 px-4 py-2 text-xs disabled:opacity-45"
                >
                  {busy === `create:${actionIndex}` ? "正在提交…" : "提交风险审批"}
                </button>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            title="当前方案没有可执行动作"
            description="演示沙盒只执行质量复检和批次冻结；其他建议仍保留为业务草案。"
          />
        )
      ) : (
        actions.map((action) => (
          <DemoActionCard
            key={action.action_id}
            action={action}
            busy={busy}
            mutate={mutate}
          />
        ))
      )}

      {error ? (
        <p className="rounded-lg border border-signal-danger/25 bg-signal-danger-soft px-3 py-2 text-xs text-signal-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function DemoActionCard({
  action,
  busy,
  mutate,
}: {
  action: DemoActionRun;
  busy: string | null;
  mutate: (key: string, operation: () => Promise<unknown>) => Promise<void>;
}) {
  const before = action.before_snapshot ?? {};
  const after = action.after_snapshot ?? {};
  const verification = action.verification_snapshot ?? {};
  const criteria = Array.isArray(verification.criteria)
    ? (verification.criteria as { criterion: string; passed: boolean; actual: unknown }[])
    : [];
  const approvedCodes = new Set(action.approvals.map((item) => item.approver_employee_code));
  const operationKey = `${action.action_id}:${action.action_status}`;

  return (
    <div className="rounded-xl border border-line bg-surface-sunken p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-ink">{action.action_title}</div>
          <div className="mt-1 text-xs text-muted">
            {action.action_no} · 批次 {action.target_reference}
          </div>
        </div>
        <div className="flex gap-2">
          <ToneChip label={action.risk_level} tone={action.risk_level === "L3" ? "risk" : "warn"} />
          <ToneChip
            label={DEMO_ACTION_STATUS_LABEL[action.action_status] ?? action.action_status}
            tone={action.action_status === "VERIFIED" ? "ok" : action.action_status === "REJECTED" ? "risk" : "warn"}
          />
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        <Meta label="审批要求" value={`${action.required_approvals} 人`} />
        <Meta label="已批准" value={`${action.approval_count} 人`} />
        <Meta label="证据" value={`${action.evidence_numbers.length} 条`} />
      </div>

      {action.action_status === "PENDING_APPROVAL" ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {!approvedCodes.has("E401") ? (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void mutate(`${operationKey}:quality`, () =>
                  api.approveDemoAction(action.action_id, "E401"),
                )
              }
              className="btn-primary px-3 py-2 text-xs disabled:opacity-45"
            >
              质量经理审批
            </button>
          ) : null}
          {!approvedCodes.has("E001") && action.required_approvals === 2 ? (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void mutate(`${operationKey}:management`, () =>
                  api.approveDemoAction(action.action_id, "E001"),
                )
              }
              className="btn-secondary px-3 py-2 text-xs disabled:opacity-45"
            >
              总经理审批
            </button>
          ) : null}
        </div>
      ) : action.action_status === "APPROVED" ? (
        <button
          type="button"
          disabled={busy !== null}
          onClick={() =>
            void mutate(`${operationKey}:execute`, () =>
              api.executeDemoAction(
                action.action_id,
                globalThis.crypto?.randomUUID?.() ?? `demo-${Date.now()}-${action.action_id}`,
              ),
            )
          }
          className="btn-primary mt-4 px-4 py-2 text-xs disabled:opacity-45"
        >
          执行批准动作
        </button>
      ) : action.action_status === "EXECUTED" ? (
        <button
          type="button"
          disabled={busy !== null}
          onClick={() =>
            void mutate(`${operationKey}:verify`, () => api.verifyDemoAction(action.action_id))
          }
          className="btn-primary mt-4 px-4 py-2 text-xs disabled:opacity-45"
        >
          重新读取数据库并复验
        </button>
      ) : null}

      {action.after_snapshot ? (
        <div className="mt-4 grid gap-2 border-t border-line pt-4 sm:grid-cols-2">
          <Meta
            label="可用库存变化"
            value={`${String(before.available_qty ?? "—")} → ${String(after.available_qty ?? "—")}`}
          />
          <Meta
            label="冻结库存批次"
            value={`${String(after.held_lot_count ?? 0)} / ${String(after.lot_count ?? 0)}`}
          />
        </div>
      ) : null}

      {criteria.length ? (
        <div className="mt-4 space-y-2 border-t border-line pt-4">
          <div className="label">结果复验</div>
          {criteria.map((item) => (
            <div key={item.criterion} className="flex items-center justify-between gap-3 text-xs">
              <span className="text-ink-soft">{item.criterion}</span>
              <span className={item.passed ? "text-signal-ok" : "text-signal-danger"}>
                {item.passed ? "通过" : "未通过"} · {String(item.actual)}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function LivePlanView({ timeline }: { timeline: MissionTimelineResponse }) {
  const planEvent = [...timeline.events]
    .reverse()
    .find((event) => event.event_type === "PLAN_CREATED");
  const steps = timeline.events.filter(
    (event) =>
      event.event_type === "PLAN_STEP" &&
      !String(event.details.step_key ?? "").startsWith("runtime_"),
  );
  const statusLabel: Record<string, string> = {
    READY: "待执行",
    RUNNING: "进行中",
    SUCCEEDED: "已完成",
    COMPLETED: "已完成",
    SKIPPED: "无需单独执行",
    FAILED: "失败",
  };

  if (!planEvent) {
    return <LoadingRows rows={4} />;
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-accent-line/20 bg-accent/[0.045] p-4">
        <div className="text-sm font-semibold text-ink">调查计划</div>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          将按以下步骤核对业务数据，取得新证据时会自动调整。
        </p>
      </div>
      <div className="space-y-2">
        {steps.map((step, index) => (
          <div
            key={step.event_id}
            className="flex items-start gap-3 rounded-xl border border-line bg-surface-sunken p-3.5"
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line text-xs text-muted">
              {index + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-ink">{step.title}</div>
              <div className="mt-1 text-xs text-muted">
                {statusLabel[String(step.status ?? "READY")] ?? String(step.status ?? "待执行")}
                {step.details.tool_name
                  ? ` · ${TOOL_LABEL[String(step.details.tool_name)] ?? String(step.details.tool_name)}`
                  : ""}
              </div>
            </div>
          </div>
        ))}
      </div>
      <p className="text-sm leading-relaxed text-muted">
        计划会持续保留；Agent 进入查询、校验和方案阶段后仍可在这里查看。
      </p>
    </div>
  );
}

function PlanView({ result }: { result: AgentInvestigationResult }) {
  const plan = result.plan;
  const questionTypeLabel = QUESTION_TYPE_LABEL[result.goal_spec.question_type] ?? "经营问题";
  const solutionRequirementLabel =
    SOLUTION_REQUIREMENT_LABEL[result.goal_spec.solution_requirement] ?? "待判断";
  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-line bg-surface-sunken p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="label">调查计划 v{result.plan_version}</span>
          <ToneChip
            label={plan.change_reason ? "因新证据重规划" : "初始计划"}
            tone={plan.change_reason ? "warn" : "idle"}
          />
        </div>
        <p className="whitespace-pre-line text-sm leading-relaxed text-ink-soft">{plan.summary}</p>
        {plan.change_reason ? (
          <p className="mt-3 rounded-lg border border-signal-warn/20 bg-signal-warn-soft px-3 py-2.5 text-xs leading-relaxed text-signal-warn">
            变更原因：{plan.change_reason}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        {plan.steps.map((step, index) => (
          <div
            key={step.step_key}
            className="rounded-xl border border-line bg-surface-sunken p-3.5"
          >
            <div className="flex items-start justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2">
                <span className="num flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-line bg-canvas-alt text-[10px] text-muted">
                  {index + 1}
                </span>
                <span className="truncate text-sm text-ink">{step.title}</span>
              </span>
              <ToneChip
                label={STEP_TYPE_LABEL[step.step_type] ?? step.step_type}
                tone={step.step_type === "APPROVE" ? "risk" : step.step_type === "VERIFY" ? "ok" : "idle"}
              />
            </div>
            <p className="mt-2 pl-7 text-xs leading-relaxed text-muted">{step.description}</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-7">
              {step.tool_name ? (
                <span className="chip border-line bg-canvas-alt text-ink-soft">
                  数据来源：{TOOL_LABEL[step.tool_name] ?? "业务数据"}
                </span>
              ) : null}
              {step.depends_on.length ? (
                <span className="text-2xs text-muted">
                  在前置业务信息核对完成后进行
                </span>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Meta label="本次问题类型" value={questionTypeLabel} />
        <Meta
          label="方案判断"
          value={`${solutionRequirementLabel}。${result.goal_spec.solution_reason}`}
        />
        <Meta label="目标识别实体" value={result.goal_spec.related_entities.join("、") || "—"} />
        <Meta label="待确认歧义" value={result.goal_spec.ambiguities.join("；") || "—"} />
      </div>
    </div>
  );
}

function FindingsView({
  result,
  onOpenEvidence,
}: {
  result: AgentInvestigationResult;
  onOpenEvidence?: (evidenceNo?: string) => void;
}) {
  const { validation, answer } = result;
  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-line bg-surface-sunken p-4">
        <div className="flex items-center justify-between">
          <span className="label">Evidence Coverage</span>
          <span className="num text-sm text-signal-ok">
            {formatPercent(validation.evidence_coverage, 0)}
          </span>
        </div>
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-canvas-alt">
          <div
            className="h-full rounded-full bg-gradient-to-r from-accent to-signal-ok"
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted">
          <span>
            有证据结论 <span className="num text-ink">{validation.supported_claims}</span>
          </span>
          <span>
            关键结论 <span className="num text-ink">{validation.total_claims}</span>
          </span>
          <span>
            校验结果{" "}
            <span className={validation.passed ? "text-signal-ok" : "text-signal-danger"}>
              {validation.passed ? "通过" : "未通过"}
            </span>
          </span>
        </div>
      </div>

      <BusinessAnswerText className="rounded-xl border border-line bg-surface-sunken p-4 text-sm leading-relaxed text-ink">
        {answer.summary}
      </BusinessAnswerText>

      <div className="space-y-2.5">
        {answer.findings.map((finding, index) => {
          const presentation = presentFinding(finding, result.observations);
          return (
            <div
              key={`${finding.domain}-${index}`}
              className="rounded-xl border border-line bg-surface-sunken p-4"
            >
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <ToneChip label={DOMAIN_LABEL[finding.domain] ?? finding.domain} tone="info" />
                <ToneChip
                  label={
                    finding.role === "RESOLUTION"
                      ? "对象定位"
                      : finding.role === "SUPPORTING"
                        ? "补充证据"
                        : finding.role === "FACT"
                          ? "已核事实"
                          : "经营风险"
                  }
                  tone={finding.role === "RISK" || !finding.role ? "risk" : "idle"}
                />
                {finding.evidence_numbers.map((evidenceNo) => (
                  <button
                    key={evidenceNo}
                    type="button"
                    onClick={() => onOpenEvidence?.(evidenceNo)}
                    className="num chip border-accent-line/25 bg-accent/[0.08] text-accent transition-colors duration-200 hover:border-accent-line/50 hover:bg-accent/20"
                  >
                    {evidenceNo}
                  </button>
                ))}
              </div>
              <h4 className="text-base font-semibold leading-relaxed text-ink">
                {presentation.title}
              </h4>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">
                {presentation.description}
              </p>
              <p className="mt-2 text-sm font-medium text-signal-risk">
                {presentation.severity}
                {presentation.metric ? ` · ${presentation.metric}` : ""}
              </p>
              <p className="mt-3 text-sm leading-relaxed text-muted">
                <span className="font-semibold text-ink">建议：</span>
                {finding.recommended_action}
              </p>
            </div>
          );
        })}
      </div>

      {answer.data_gaps.length ? (
        <div className="rounded-xl border border-line bg-surface-sunken p-4">
          <div className="label mb-2">数据缺口</div>
          <ul className="space-y-1.5 text-xs leading-relaxed text-muted">
            {answer.data_gaps.map((gap) => (
              <li key={gap} className="flex gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-signal-warn/70" />
                {gap}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {answer.next_questions.length ? (
        <div className="rounded-xl border border-line bg-surface-sunken p-4">
          <div className="label mb-2">建议追问</div>
          <ul className="space-y-1.5 text-xs leading-relaxed text-muted">
            {answer.next_questions.map((question) => (
              <li key={question} className="flex gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-signal-info/70" />
                {question}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function SolutionsView({
  result,
  onOpenEvidence,
}: {
  result: AgentInvestigationResult;
  onOpenEvidence?: (evidenceNo?: string) => void;
}) {
  const portfolio = result.solution_portfolio;
  if (!portfolio) {
    if (result.goal_spec.solution_requirement === "NOT_NEEDED") {
      return (
        <div className="rounded-xl border border-signal-ok/30 bg-signal-ok-soft p-5">
          <div className="mb-3">
            <ToneChip label="无需候选方案" tone="ok" />
          </div>
          <h3 className="text-base font-bold text-ink">此问题不需要候选方案</h3>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">
            {result.goal_spec.solution_reason}
          </p>
          <p className="mt-3 border-t border-signal-ok/20 pt-3 text-xs leading-relaxed text-muted">
            本次交付以事实结论和证据为准，没有待执行动作，也不产生审批项。
          </p>
        </div>
      );
    }
    if (result.goal_spec.solution_requirement === "OPTIONAL") {
      return (
        <div className="rounded-xl border border-line bg-surface-sunken p-5">
          <div className="mb-3">
            <ToneChip label="本次未生成方案" tone="idle" />
          </div>
          <h3 className="text-base font-bold text-ink">当前交付不包含多方案比较</h3>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">
            {result.goal_spec.solution_reason}
          </p>
          <p className="mt-3 border-t border-line pt-3 text-xs leading-relaxed text-muted">
            回答中可以包含下一步方向，但没有生成主方案、备选方案或风险审批项。
          </p>
        </div>
      );
    }
    // 方案生成降级：调查成功、证据可用，只是最后一步模型调用失败。
    // 必须与"尚未生成"区分开，否则会让人误以为整次任务失败。
    if (result.solution_portfolio_error) {
      return (
        <div className="space-y-3">
          <div className="rounded-xl border border-signal-warn/40 bg-signal-warn-soft p-4">
            <div className="mb-2">
              <ToneChip label="方案生成已降级" tone="warn" />
            </div>
            <p className="text-xs leading-relaxed text-signal-warn">
              调查本身已完成，证据与发现可正常使用；但生成候选方案的最后一次模型调用未通过校验，
              因此本次没有方案组合与风险清单。这属于可恢复的局部失败，不是调查失败。
            </p>
            <pre className="mt-3 max-h-32 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-surface-sunken px-3 py-2.5 font-mono text-[10px] leading-relaxed text-muted">
              {result.solution_portfolio_error}
            </pre>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              可重新运行调查再试一次；失败原因已记录在审计时间线中。
            </p>
          </div>
          <p className="text-[11px] leading-relaxed text-muted/80">
            「证据发现」中的事实结论不受影响——它们由执行器直接依据工具结果生成，
            不依赖这一步模型输出。
          </p>
        </div>
      );
    }
    return (
      <EmptyState
        title="候选方案尚未完成"
        description="问题已被判断为需要完整方案，但当前运行尚未返回可用的方案组合。"
      />
    );
  }
  const riskByKey = new Map(result.risk_assessments.map((item) => [item.solution_key, item]));
  const recommendedCandidate = portfolio.candidates.find(
    (candidate) => candidate.solution_key === portfolio.recommended_solution_key,
  );
  const orderedCandidates = recommendedCandidate
    ? [recommendedCandidate, ...portfolio.candidates.filter((item) => item !== recommendedCandidate)]
    : portfolio.candidates;

  return (
    <div>
      {result.solution_portfolio_error ? (
        <div className="mb-5 border-l-2 border-signal-warn bg-signal-warn/[0.05] px-4 py-3.5">
          <div className="mb-2"><ToneChip label="确定性备选方案" tone="warn" /></div>
          <p className="text-sm leading-relaxed text-signal-warn">
            模型方案格式未通过校验，以下方案由系统直接依据证据生成，已列明负责人、时限和完成标准，且不会自动执行。
          </p>
        </div>
      ) : null}
      {orderedCandidates.map((candidate) => {
        const recommended = candidate.solution_key === portfolio.recommended_solution_key;
        const risk = riskByKey.get(candidate.solution_key);
        return (
          <section
            key={candidate.solution_key}
            className={`border-b py-6 last:border-b-0 ${
              recommended
                ? "border-accent-line/30 bg-accent/[0.045] px-4"
                : "border-line px-1"
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-muted">候选方案</span>
              {recommended ? <ToneChip label="推荐" tone="info" /> : null}
              {risk ? (
                <ToneChip
                  label={DECISION_LABEL[risk.decision] ?? risk.decision}
                  tone={RISK_META[risk.risk_level].tone}
                />
              ) : null}
            </div>
            <h4 className="mt-2 text-base font-bold leading-snug text-ink">{candidate.title}</h4>
            <p className="mt-2 text-sm leading-relaxed text-muted">{candidate.summary}</p>

            {recommended ? (
              <div className="mt-4 border-l-2 border-accent-line bg-accent/[0.04] px-3 py-2.5">
                <div className="text-xs font-semibold text-accent">推荐理由</div>
                <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                  {portfolio.recommendation_reason}
                </p>
              </div>
            ) : null}

            <div className="mt-5">
              <h5 className="text-sm font-semibold text-ink">执行步骤</h5>
              <ol className="mt-3 space-y-5">
                {candidate.actions.map((action, actionIndex) => (
                  <li key={`${action.title}-${actionIndex}`} className="border-l-2 border-white/[0.1] pl-4">
                    <div className="flex items-start gap-3">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-canvas-alt text-xs font-semibold text-ink">
                        {actionIndex + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs text-muted">
                          {ACTION_TYPE_LABEL[action.action_type] ?? "业务处理草案"}
                        </div>
                        <h6 className="mt-1 text-sm font-semibold leading-relaxed text-ink">
                          {action.title}
                        </h6>
                      </div>
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                      {action.description}
                    </p>
                    <dl className="mt-3 grid gap-x-5 gap-y-2 text-xs sm:grid-cols-2">
                      <div>
                        <dt className="text-muted">负责人</dt>
                        <dd className="mt-0.5 text-ink">{action.owner_role || "待负责人确认"}</dd>
                      </div>
                      <div>
                        <dt className="text-muted">完成时限</dt>
                        <dd className="mt-0.5 text-ink">{action.time_window || "待负责人确认"}</dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="text-muted">完成标准</dt>
                        <dd className="mt-0.5 leading-relaxed text-ink">
                          {action.completion_criteria || "需形成可复核的处理记录并完成内部确认"}
                        </dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="text-muted">预期结果</dt>
                        <dd className="mt-0.5 leading-relaxed text-signal-ok/90">
                          {action.expected_effect}
                        </dd>
                      </div>
                    </dl>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {action.evidence_numbers.map((evidenceNo) => (
                      <button
                        key={evidenceNo}
                        type="button"
                        onClick={() => onOpenEvidence?.(evidenceNo)}
                        className="num font-mono text-[10px] text-accent/80 underline-offset-2 hover:underline"
                      >
                        {evidenceNo}
                      </button>
                    ))}
                  </div>
                  </li>
                ))}
              </ol>
            </div>

            <div className="mt-5 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
              <Bullets title="优势" items={candidate.advantages} tone="ok" />
              <Bullets title="代价与限制" items={candidate.tradeoffs} tone="warn" />
            </div>
          </section>
        );
      })}
    </div>
  );
}

function RiskView({ result }: { result: AgentInvestigationResult }) {
  if (!result.risk_assessments.length) {
    if (result.goal_spec.solution_requirement !== "REQUIRED") {
      return (
        <EmptyState
          title="本次无需风险审批"
          description={`${result.goal_spec.solution_reason} 当前没有待执行方案，因此不进入权限与风险门控。`}
        />
      );
    }
    return (
      <EmptyState
        title="风险审批尚未完成"
        description="问题需要完整方案，但当前还没有可供风险门控评估的方案。"
      />
    );
  }
  return (
    <div className="space-y-3">
      {result.risk_assessments.map((assessment) => {
        const meta = RISK_META[assessment.risk_level];
        const factors = [
          { label: "金额影响", value: Number(assessment.financial_impact_score) },
          { label: "不可逆性", value: Number(assessment.irreversibility_score) },
          { label: "权限敏感度", value: Number(assessment.permission_sensitivity_score) },
          { label: "数据置信度", value: Number(assessment.data_confidence) },
        ];
        return (
          <div
            key={assessment.solution_key}
            className="rounded-xl border border-line bg-surface-sunken p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <ToneChip label={meta.label} tone={meta.tone} />
                <ToneChip
                  label={DECISION_LABEL[assessment.decision] ?? assessment.decision}
                  tone={meta.tone}
                />
                <span className="num text-2xs text-muted">{assessment.solution_key}</span>
              </div>
              <span className="num text-sm text-ink">
                R = {formatDecimal(assessment.risk_score)}
              </span>
            </div>

            <div className="mt-3 grid gap-x-5 gap-y-2.5 sm:grid-cols-2">
              {factors.map((factor) => (
                <div key={factor.label}>
                  <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
                    <span>{factor.label}</span>
                    <span className="num">{formatDecimal(factor.value)}</span>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-canvas-alt">
                    <div
                      className={`h-full rounded-full ${
                        factor.value > 0.6
                          ? "bg-signal-danger/80"
                          : factor.value > 0.35
                            ? "bg-signal-warn/80"
                            : "bg-signal-ok/70"
                      }`}
                    />
                  </div>
                </div>
              ))}
            </div>

            <p className="mt-3 text-xs leading-relaxed text-ink-soft">
              {assessment.decision_reason}
            </p>

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {assessment.matched_rules.map((rule) => (
                <span
                  key={rule}
                  className="chip border-line bg-canvas-alt font-mono text-[10px] text-muted"
                >
                  {rule}
                </span>
              ))}
            </div>
          </div>
        );
      })}

      <div className="rounded-xl border border-line bg-surface-sunken p-4">
        <div className="label mb-2">门控规则</div>
        <p className="text-xs leading-relaxed text-muted">
          R = w1×金额影响 + w2×不可逆性 + w3×权限敏感度 + w4×(1−数据置信度)。
          硬性权限规则优先于风险分数，L0 自动读取、L1 生成草稿、L2 单人审批、L3 多人审批或禁止自动执行。
        </p>
      </div>
    </div>
  );
}

function Bullets({
  title,
  items,
  tone,
}: {
  title: string;
  items: string[];
  tone: "ok" | "warn";
}) {
  const dot = tone === "ok" ? "bg-signal-ok/70" : "bg-signal-warn/70";
  return (
    <div>
      <div className="label mb-2">{title}</div>
      <ul className="space-y-1.5 text-[11px] leading-relaxed text-muted">
        {items.map((item) => (
          <li key={item} className="flex gap-2">
            <span className={`mt-1.5 h-1 w-1 shrink-0 rounded-full ${dot}`} />
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface-sunken p-3.5">
      <div className="label mb-1.5">{label}</div>
      <p className="text-xs leading-relaxed text-ink-soft">{value}</p>
    </div>
  );
}

export function RunSummaryStrip({
  result,
  durationMs,
}: {
  result: AgentInvestigationResult;
  durationMs?: number;
}) {
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-surface-sunken sm:grid-cols-4">
      <Cell label="计划版本" value={`v${result.plan_version}`} />
      <Cell label="证据覆盖率" value={formatPercent(result.validation.evidence_coverage, 0)} />
      <Cell label="工具观测" value={formatNumber(result.observations.length)} />
      <Cell label="模型耗时" value={formatDuration(durationMs ?? null)} />
    </div>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-3.5 py-3">
      <div className="label mb-1">{label}</div>
      <div className="num text-sm text-ink">{value}</div>
    </div>
  );
}
