import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";

import type {
  AgentInvestigationResult,
  MissionTimelineResponse,
} from "@/api/types";
import { EASE } from "@/components/ui/Motion";
import { EmptyState, LoadingRows, ToneChip } from "@/components/ui/Card";
import { TimelineStream } from "./TimelineStream";
import {
  ACTION_TYPE_LABEL,
  DECISION_LABEL,
  DOMAIN_LABEL,
  RISK_META,
  SEVERITY_TONE,
  STEP_TYPE_LABEL,
  TOOL_LABEL,
  formatDecimal,
  formatDuration,
  formatNumber,
  formatPercent,
} from "@/lib/format";

type TabKey = "plan" | "findings" | "solutions" | "risk" | "timeline";

const TABS: { key: TabKey; label: string }[] = [
  { key: "plan", label: "调查计划" },
  { key: "findings", label: "证据发现" },
  { key: "solutions", label: "候选方案" },
  { key: "risk", label: "风险门控" },
  { key: "timeline", label: "审计时间线" },
];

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

  useEffect(() => {
    setTab(defaultTab);
  }, [defaultTab]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative flex gap-1 border-b border-white/[0.07] px-3 pt-3">
        {TABS.map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`relative rounded-lg px-3 py-2 text-xs transition-colors duration-300 ${
                active ? "text-mist-50" : "text-mist-300 hover:text-mist-100"
              }`}
            >
              {item.label}
              {active ? (
                <motion.span
                  layoutId="inspector-tab"
                  className="absolute inset-x-2 -bottom-[1px] h-[2px] rounded-full bg-amber-core"
                  transition={{ duration: 0.36, ease: EASE }}
                />
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <AnimatePresence mode="wait">
          <motion.div
            key={tab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.28, ease: EASE }}
          >
            {loading && !result ? (
              <LoadingRows rows={4} />
            ) : tab === "timeline" ? (
              <TimelineStream
                events={timeline?.events ?? []}
                onOpenEvidence={onOpenEvidence}
              />
            ) : !result ? (
              <EmptyState
                title="等待调查结果"
                description="任务进入终态后，这里会显示结构化计划、证据发现、候选方案与风险门控结论。"
              />
            ) : tab === "plan" ? (
              <PlanView result={result} />
            ) : tab === "findings" ? (
              <FindingsView result={result} onOpenEvidence={onOpenEvidence} />
            ) : tab === "solutions" ? (
              <SolutionsView result={result} onOpenEvidence={onOpenEvidence} />
            ) : (
              <RiskView result={result} />
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

function PlanView({ result }: { result: AgentInvestigationResult }) {
  const plan = result.plan;
  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="label">Plan v{result.plan_version}</span>
          <ToneChip
            label={plan.change_reason ? "因新证据重规划" : "初始计划"}
            tone={plan.change_reason ? "warn" : "idle"}
          />
        </div>
        <p className="text-xs leading-relaxed text-mist-200">{plan.summary}</p>
        {plan.change_reason ? (
          <p className="mt-3 rounded-lg border border-signal-warn/20 bg-signal-warn/[0.06] px-3 py-2.5 text-xs leading-relaxed text-signal-warn/90">
            变更原因：{plan.change_reason}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        {plan.steps.map((step, index) => (
          <motion.div
            key={step.step_key}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: EASE, delay: Math.min(index * 0.04, 0.3) }}
            className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5"
          >
            <div className="flex items-start justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2">
                <span className="num flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-white/10 bg-white/[0.04] text-[10px] text-mist-300">
                  {index + 1}
                </span>
                <span className="truncate text-sm text-mist-100">{step.title}</span>
              </span>
              <ToneChip
                label={STEP_TYPE_LABEL[step.step_type] ?? step.step_type}
                tone={step.step_type === "APPROVE" ? "risk" : step.step_type === "VERIFY" ? "ok" : "idle"}
              />
            </div>
            <p className="mt-2 pl-7 text-xs leading-relaxed text-mist-300">{step.description}</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-7">
              {step.tool_name ? (
                <span className="chip border-white/10 bg-white/[0.03] text-mist-200">
                  {TOOL_LABEL[step.tool_name] ?? step.tool_name}
                </span>
              ) : null}
              {step.depends_on.length ? (
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-mist-300/70">
                  depends_on: {step.depends_on.join(", ")}
                </span>
              ) : (
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-mist-300/70">
                  无前置依赖
                </span>
              )}
            </div>
          </motion.div>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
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
      <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
        <div className="flex items-center justify-between">
          <span className="label">Evidence Coverage</span>
          <span className="num text-sm text-signal-ok">
            {formatPercent(validation.evidence_coverage, 0)}
          </span>
        </div>
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${validation.evidence_coverage * 100}%` }}
            transition={{ duration: 1, ease: EASE }}
            className="h-full rounded-full bg-gradient-to-r from-amber-core to-signal-ok"
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-mist-300">
          <span>
            有证据结论 <span className="num text-mist-100">{validation.supported_claims}</span>
          </span>
          <span>
            关键结论 <span className="num text-mist-100">{validation.total_claims}</span>
          </span>
          <span>
            校验结果{" "}
            <span className={validation.passed ? "text-signal-ok" : "text-signal-danger"}>
              {validation.passed ? "通过" : "未通过"}
            </span>
          </span>
        </div>
      </div>

      <p className="rounded-xl border border-white/[0.07] bg-ink-900/40 p-4 text-sm leading-relaxed text-mist-100">
        {answer.summary}
      </p>

      <div className="space-y-2.5">
        {answer.findings.map((finding, index) => (
          <motion.div
            key={`${finding.domain}-${index}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: EASE, delay: Math.min(index * 0.05, 0.3) }}
            className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5"
          >
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <ToneChip label={DOMAIN_LABEL[finding.domain] ?? finding.domain} tone="info" />
              <ToneChip
                label={finding.severity}
                tone={SEVERITY_TONE[finding.severity] ?? "idle"}
              />
              {finding.evidence_numbers.map((evidenceNo) => (
                <button
                  key={evidenceNo}
                  type="button"
                  onClick={() => onOpenEvidence?.(evidenceNo)}
                  className="num chip border-amber-core/25 bg-amber-core/[0.08] text-amber-glow transition-all duration-300 hover:border-amber-core/50 hover:bg-amber-core/20"
                >
                  {evidenceNo}
                </button>
              ))}
            </div>
            <p className="text-sm leading-relaxed text-mist-100">{finding.statement}</p>
            <p className="mt-2 text-xs leading-relaxed text-mist-300">
              建议动作：{finding.recommended_action}
            </p>
          </motion.div>
        ))}
      </div>

      {answer.data_gaps.length ? (
        <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
          <div className="label mb-2">数据缺口</div>
          <ul className="space-y-1.5 text-xs leading-relaxed text-mist-300">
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
        <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
          <div className="label mb-2">建议追问</div>
          <ul className="space-y-1.5 text-xs leading-relaxed text-mist-300">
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
    // 方案生成降级：调查成功、证据可用，只是最后一步模型调用失败。
    // 必须与"尚未生成"区分开，否则会让人误以为整次任务失败。
    if (result.solution_portfolio_error) {
      return (
        <div className="space-y-3">
          <div className="rounded-xl border border-signal-warn/25 bg-signal-warn/[0.06] p-4">
            <div className="mb-2">
              <ToneChip label="方案生成已降级" tone="warn" />
            </div>
            <p className="text-xs leading-relaxed text-signal-warn/90">
              调查本身已完成，证据与发现可正常使用；但生成候选方案的最后一次模型调用未通过校验，
              因此本次没有方案组合与风险清单。这属于可恢复的局部失败，不是调查失败。
            </p>
            <pre className="mt-3 max-h-32 overflow-auto whitespace-pre-wrap rounded-lg border border-white/[0.07] bg-ink-950/70 px-3 py-2.5 font-mono text-[10px] leading-relaxed text-mist-300">
              {result.solution_portfolio_error}
            </pre>
            <p className="mt-2 text-[11px] leading-relaxed text-mist-300">
              可重新运行调查再试一次；失败原因已记录在审计时间线中。
            </p>
          </div>
          <p className="text-[11px] leading-relaxed text-mist-300/80">
            「证据发现」中的事实结论不受影响——它们由执行器直接依据工具结果生成，
            不依赖这一步模型输出。
          </p>
        </div>
      );
    }
    return (
      <EmptyState
        title="暂无候选方案"
        description="只读调查阶段可能尚未生成方案组合；任务进入 ACTION_PENDING 后会出现多目标比较结果。"
      />
    );
  }
  const riskByKey = new Map(result.risk_assessments.map((item) => [item.solution_key, item]));

  return (
    <div className="space-y-4">
      <p className="rounded-xl border border-amber-core/25 bg-amber-core/[0.07] p-4 text-xs leading-relaxed text-amber-glow/95">
        推荐方案理由：{portfolio.recommendation_reason}
      </p>

      {portfolio.candidates.map((candidate, index) => {
        const recommended = candidate.solution_key === portfolio.recommended_solution_key;
        const risk = riskByKey.get(candidate.solution_key);
        return (
          <motion.div
            key={candidate.solution_key}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.44, ease: EASE, delay: Math.min(index * 0.06, 0.32) }}
            className={`rounded-xl border p-4 ${
              recommended
                ? "border-amber-core/35 bg-amber-core/[0.055]"
                : "border-white/[0.07] bg-white/[0.02]"
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              {recommended ? <ToneChip label="推荐" tone="warn" /> : null}
              {risk ? (
                <ToneChip
                  label={`${risk.risk_level} ${DECISION_LABEL[risk.decision] ?? risk.decision}`}
                  tone={RISK_META[risk.risk_level].tone}
                />
              ) : null}
              <span className="num text-2xs text-mist-300/70">{candidate.solution_key}</span>
            </div>
            <h4 className="mt-2.5 text-sm font-medium text-mist-50">{candidate.title}</h4>
            <p className="mt-1.5 text-xs leading-relaxed text-mist-300">{candidate.summary}</p>

            <div className="mt-3 space-y-2">
              {candidate.actions.map((action) => (
                <div
                  key={action.title}
                  className="rounded-lg border border-white/[0.06] bg-ink-900/40 px-3 py-2.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <ToneChip
                      label={ACTION_TYPE_LABEL[action.action_type] ?? action.action_type}
                      tone="idle"
                    />
                    <span className="text-xs text-mist-100">{action.title}</span>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-mist-300">
                    {action.description}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-signal-ok/85">
                    预期效果：{action.expected_effect}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {action.evidence_numbers.map((evidenceNo) => (
                      <button
                        key={evidenceNo}
                        type="button"
                        onClick={() => onOpenEvidence?.(evidenceNo)}
                        className="num font-mono text-[10px] text-amber-glow/80 underline-offset-2 hover:underline"
                      >
                        {evidenceNo}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Bullets title="优势" items={candidate.advantages} tone="ok" />
              <Bullets title="取舍" items={candidate.tradeoffs} tone="warn" />
            </div>
          </motion.div>
        );
      })}
    </div>
  );
}

function RiskView({ result }: { result: AgentInvestigationResult }) {
  if (!result.risk_assessments.length) {
    return (
      <EmptyState
        title="暂无风险审查记录"
        description="风险门控在方案生成后执行：模型不能绕过策略，L2/L3 动作必须人工审批。"
      />
    );
  }
  return (
    <div className="space-y-3">
      {result.risk_assessments.map((assessment, index) => {
        const meta = RISK_META[assessment.risk_level];
        const factors = [
          { label: "金额影响", value: Number(assessment.financial_impact_score) },
          { label: "不可逆性", value: Number(assessment.irreversibility_score) },
          { label: "权限敏感度", value: Number(assessment.permission_sensitivity_score) },
          { label: "数据置信度", value: Number(assessment.data_confidence) },
        ];
        return (
          <motion.div
            key={assessment.solution_key}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.42, ease: EASE, delay: Math.min(index * 0.06, 0.3) }}
            className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <ToneChip label={meta.label} tone={meta.tone} />
                <ToneChip
                  label={DECISION_LABEL[assessment.decision] ?? assessment.decision}
                  tone={meta.tone}
                />
                <span className="num text-2xs text-mist-300/70">{assessment.solution_key}</span>
              </div>
              <span className="num text-sm text-mist-50">
                R = {formatDecimal(assessment.risk_score)}
              </span>
            </div>

            <div className="mt-3 grid gap-x-5 gap-y-2.5 sm:grid-cols-2">
              {factors.map((factor) => (
                <div key={factor.label}>
                  <div className="mb-1 flex items-center justify-between text-[11px] text-mist-300">
                    <span>{factor.label}</span>
                    <span className="num">{formatDecimal(factor.value)}</span>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.07]">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.min(factor.value, 1) * 100}%` }}
                      transition={{ duration: 0.8, ease: EASE, delay: 0.1 + index * 0.05 }}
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

            <p className="mt-3 text-xs leading-relaxed text-mist-200">
              {assessment.decision_reason}
            </p>

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {assessment.matched_rules.map((rule) => (
                <span
                  key={rule}
                  className="chip border-white/10 bg-white/[0.03] font-mono text-[10px] text-mist-300"
                >
                  {rule}
                </span>
              ))}
            </div>
          </motion.div>
        );
      })}

      <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
        <div className="label mb-2">门控规则</div>
        <p className="text-xs leading-relaxed text-mist-300">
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
      <ul className="space-y-1.5 text-[11px] leading-relaxed text-mist-300">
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
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5">
      <div className="label mb-1.5">{label}</div>
      <p className="text-xs leading-relaxed text-mist-200">{value}</p>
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
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.02] sm:grid-cols-4">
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
      <div className="num text-sm text-mist-100">{value}</div>
    </div>
  );
}
