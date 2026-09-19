import type {
  GroundedFinding,
  MissionPriority,
  MissionStatus,
  RiskLevel,
  ToolObservation,
} from "@/api/types";

/** 金额、数量、时间等展示格式。财务金额一律按字符串处理，避免二进制浮点误差。 */

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

export function formatClock(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function relativeTime(value: string | null | undefined): string {
  if (!value) return "—";
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return value;
  const diff = Date.now() - timestamp;
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? "前" : "后";
  if (abs < 45_000) return "刚刚";
  if (abs < 3_600_000) return `${Math.round(abs / 60_000)} 分钟${suffix}`;
  if (abs < 86_400_000) return `${Math.round(abs / 3_600_000)} 小时${suffix}`;
  return `${Math.round(abs / 86_400_000)} 天${suffix}`;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)} 分 ${Math.round((ms % 60_000) / 1000)} 秒`;
}

export function formatNumber(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(num)) return String(value);
  return num.toLocaleString("zh-CN");
}

export function formatCompact(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(num)) return String(value);
  if (Math.abs(num) >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (Math.abs(num) >= 10_000) return `${(num / 10_000).toFixed(1)} 万`;
  return num.toLocaleString("zh-CN");
}

/** 财务金额：字符转千分位，仅做展示，不参与运算。 */
export function formatMoney(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const raw = typeof value === "string" ? value : String(value);
  const num = Number(raw);
  if (Number.isNaN(num)) return raw;
  return num.toLocaleString("zh-CN", {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function formatPercent(value: number | string | null | undefined, digits = 0): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(num)) return String(value);
  return `${(num * 100).toFixed(digits)}%`;
}

export function formatDecimal(value: string | number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(num)) return String(value);
  return num.toFixed(digits);
}

export function truncate(text: string, max = 60): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

/* ----------------------------------------------------------- 语义化标签 */

export interface StatusMeta {
  label: string;
  tone: "ok" | "info" | "warn" | "risk" | "danger" | "idle";
  running: boolean;
}

const STATUS_META: Record<MissionStatus, StatusMeta> = {
  PLANNING: { label: "正在理解目标", tone: "info", running: true },
  INVESTIGATING: { label: "正在查证", tone: "info", running: true },
  EXECUTING: { label: "正在处理", tone: "warn", running: true },
  VERIFYING: { label: "正在复验", tone: "warn", running: true },
  ACTION_PENDING: { label: "等你批准", tone: "risk", running: false },
  COMPLETED: { label: "已完成", tone: "ok", running: false },
  PARTIAL: { label: "部分完成", tone: "warn", running: false },
  FAILED: { label: "未成功", tone: "danger", running: false },
  CANCELLED: { label: "已取消", tone: "idle", running: false },
};

export function statusMeta(status: string | null | undefined): StatusMeta {
  if (!status) return { label: "未知", tone: "idle", running: false };
  return (
    STATUS_META[status as MissionStatus] ?? {
      label: status,
      tone: "idle",
      running: false,
    }
  );
}

export const RUN_STATUS_META: Record<string, StatusMeta> = {
  RUNNING: { label: "运行中", tone: "info", running: true },
  SUCCEEDED: { label: "成功", tone: "ok", running: false },
  FAILED: { label: "失败", tone: "danger", running: false },
};

export const PRIORITY_META: Record<MissionPriority, StatusMeta> = {
  LOW: { label: "低", tone: "idle", running: false },
  MEDIUM: { label: "中", tone: "info", running: false },
  HIGH: { label: "高", tone: "risk", running: false },
  CRITICAL: { label: "紧急", tone: "danger", running: false },
};

export const RISK_META: Record<RiskLevel, { label: string; tone: StatusMeta["tone"]; desc: string }> = {
  L0: { label: "L0 自动", tone: "ok", desc: "自动读取与计算" },
  L1: { label: "L1 草稿", tone: "info", desc: "自动生成草稿，不对外承诺" },
  L2: { label: "L2 审批", tone: "risk", desc: "单人审批后执行" },
  L3: { label: "L3 双审", tone: "danger", desc: "多人审批或禁止自动执行" },
};

export const DECISION_LABEL: Record<string, string> = {
  DRAFT_ONLY: "仅生成草稿",
  REQUIRE_APPROVAL: "需单人审批",
  REQUIRE_DUAL_APPROVAL: "需多人审批",
  DENY: "禁止自动执行",
};

export const SEVERITY_TONE: Record<string, StatusMeta["tone"]> = {
  INFO: "idle",
  LOW: "ok",
  MEDIUM: "warn",
  HIGH: "risk",
  CRITICAL: "danger",
};

export const SEVERITY_LABEL: Record<string, string> = {
  INFO: "一般提醒",
  LOW: "低风险",
  MEDIUM: "中风险",
  HIGH: "高风险",
  CRITICAL: "紧急风险",
};

export const DOMAIN_LABEL: Record<string, string> = {
  ORDER: "订单履约",
  INVENTORY: "库存",
  SUPPLY: "供应链",
  LOGISTICS: "物流",
  SALES: "销售",
  FINANCE: "财务",
  QUALITY: "质量",
  PRODUCTION: "生产",
  SUPPLY_CHAIN: "供应链",
  OPERATIONS: "综合经营",
};

export const STEP_TYPE_LABEL: Record<string, string> = {
  QUERY: "查询",
  CALCULATE: "计算",
  DECIDE: "决策",
  APPROVE: "审批",
  EXECUTE: "执行",
  VERIFY: "复验",
  REPORT: "报告",
};

export const TOOL_LABEL: Record<string, string> = {
  find_customer_orders: "客户与订单查找",
  get_order_fulfillment_risk: "订单履约风险",
  get_inventory_availability: "库存可用量",
  get_expiring_inventory: "临期库存",
  calculate_production_requirements: "生产需求测算",
  get_purchase_arrival_risk: "采购到货风险",
  get_customer_credit_exposure: "客户信用敞口",
  get_quality_batch_risk: "批次质量风险",
  get_quality_batch_impact: "批次影响追溯",
  scan_operating_anomalies: "经营异常扫描",
  get_sales_trend: "销售趋势",
  get_logistics_delay_risk: "物流延误风险",
  compare_action_scenarios: "方案比较",
  submit_approval_request: "提交审批",
  verify_business_outcome: "结果复验",
};

export const ACTION_TYPE_LABEL: Record<string, string> = {
  REVIEW_ONLY: "仅复核",
  CONTACT_CUSTOMER: "联系客户",
  REQUEST_PAYMENT: "催收账款",
  PRIORITIZE_EXPIRING_STOCK: "临期优先出货",
  CUSTOMER_NOTIFICATION_DRAFT: "客户通知草稿",
  QUALITY_REINSPECTION_DRAFT: "质量复检草稿",
  PRODUCTION_PLAN_DRAFT: "生产计划草稿",
  PARTIAL_FULFILLMENT_DRAFT: "部分交付草稿",
  WAREHOUSE_TRANSFER_DRAFT: "跨仓调拨草稿",
  INVENTORY_HOLD_DRAFT: "库存冻结草稿",
};

export const EVENT_TYPE_LABEL: Record<string, string> = {
  PROGRESS: "实时进度",
  MISSION_CREATED: "任务创建",
  AGENT_RUN: "Agent 运行",
  PLAN_CREATED: "计划版本",
  PLAN_STEP: "计划步骤",
  TOOL_INVOCATION: "工具调用",
  POLICY_DECISION: "风险审查",
  ARTIFACT_CREATED: "交付物",
};

export const MONITORING_STATUS_LABEL: Record<string, { label: string; tone: StatusMeta["tone"] }> = {
  RUNNING: { label: "运行中", tone: "info" },
  SUCCEEDED: { label: "已触发调查", tone: "ok" },
  SKIPPED_NO_ANOMALIES: { label: "无异常跳过", tone: "idle" },
  SKIPPED_UNCHANGED: { label: "异常未变化跳过", tone: "idle" },
  FAILED: { label: "失败", tone: "danger" },
};

export function toneClasses(tone: StatusMeta["tone"]): string {
  switch (tone) {
    case "ok":
      return "border-signal-ok/30 bg-signal-ok-soft text-signal-ok";
    case "info":
      return "border-signal-info/30 bg-signal-info-soft text-signal-info";
    case "warn":
      return "border-signal-warn/30 bg-signal-warn-soft text-signal-warn";
    case "risk":
      return "border-signal-risk/30 bg-signal-risk-soft text-signal-risk";
    case "danger":
      return "border-signal-danger/30 bg-signal-danger-soft text-signal-danger";
    default:
      return "border-line bg-canvas-alt text-muted";
  }
}

export function toneDot(tone: StatusMeta["tone"]): string {
  switch (tone) {
    case "ok":
      return "bg-signal-ok";
    case "info":
      return "bg-signal-info";
    case "warn":
      return "bg-signal-warn";
    case "risk":
      return "bg-signal-risk";
    case "danger":
      return "bg-signal-danger";
    default:
      return "bg-faint";
  }
}

export function formatBusinessText(value: string): string {
  return value.replace(/(?<![\d.])(-?\d+)\.(\d+)(?![\d.])/g, (_match, whole, rawFraction) => {
    const fraction = String(rawFraction).replace(/0+$/, "");
    const normalized = fraction ? `${whole}.${fraction}` : String(whole);
    const numeric = Number(normalized);
    return Number.isNaN(numeric)
      ? normalized
      : numeric.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  });
}

const METRIC_LABEL: Record<string, string> = {
  shortage_qty: "履约缺口",
  safety_stock_gap: "安全库存缺口",
  days_to_expiry: "剩余保质期",
  days_overdue: "逾期天数",
  amount_over_limit: "信用超限金额",
  overdue_receivable: "逾期应收金额",
  complaint_count: "投诉数量",
  sales_decline_rate: "销售额降幅",
};

const UNIT_LABEL: Record<string, string> = {
  CNY: "元",
  QTY: "数量单位",
  CASE: "箱",
  PCS: "件",
  KG: "千克",
  DAY: "天",
  COUNT: "条",
  PERCENT: "%",
};

export interface FindingPresentation {
  title: string;
  description: string;
  metric: string | null;
  severity: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

interface FindingSource {
  toolName: string;
  record: Record<string, unknown>;
}

function findSourceRecord(
  evidenceNumbers: string[],
  observations: ToolObservation[],
): FindingSource | null {
  for (const observation of observations) {
    const evidence = Array.isArray(observation.output.evidence)
      ? observation.output.evidence
      : [];
    const records = Array.isArray(observation.output.records)
      ? observation.output.records
      : Array.isArray(observation.output.lines)
        ? observation.output.lines
        : [];
    const index = evidence.findIndex((item) => {
      const evidenceRecord = asRecord(item);
      return evidenceRecord
        ? evidenceNumbers.includes(String(evidenceRecord.evidence_no ?? ""))
        : false;
    });
    const record = index >= 0 ? asRecord(records[index]) : null;
    if (record) return { toolName: observation.tool_name, record };
  }
  return null;
}

function metricNumber(value: unknown): string {
  const numeric = Number(value);
  if (Number.isNaN(numeric)) return String(value ?? "—");
  return numeric.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
}

function value(record: Record<string, unknown>, key: string, fallback = "—"): string {
  const raw = record[key];
  return raw === null || raw === undefined || raw === "" ? fallback : String(raw);
}

function quantityUnit(record: Record<string, unknown>): string {
  const raw = value(record, "base_unit", "");
  return raw ? (UNIT_LABEL[raw] ?? raw) : "个单位";
}

function presentToolRecord(
  toolName: string,
  record: Record<string, unknown>,
): Pick<FindingPresentation, "title" | "description" | "metric"> | null {
  const unit = quantityUnit(record);
  switch (toolName) {
    case "get_order_fulfillment_risk": {
      const shortage = Number(record.shortage_qty ?? 0);
      return {
        title: shortage > 0
          ? `订单 ${value(record, "order_no")} 存在 ${metricNumber(shortage)}${unit}履约缺口`
          : `订单 ${value(record, "order_no")} 当前库存可满足需求`,
        description: `${value(record, "customer_name")}待交付 ${metricNumber(record.open_qty)}${unit}，当前可用 ${metricNumber(record.available_qty)}${unit}，要求交期 ${formatDate(value(record, "requested_delivery_date"))}。`,
        metric: `履约缺口：${metricNumber(record.shortage_qty)}${unit}`,
      };
    }
    case "get_inventory_availability": {
      const gap = Math.max(Number(record.safety_stock_qty ?? 0) - Number(record.available_qty ?? 0), 0);
      return {
        title: gap > 0
          ? `${value(record, "item_name", value(record, "item_code"))}低于安全库存 ${metricNumber(gap)}${unit}`
          : `${value(record, "item_name", value(record, "item_code"))}库存可用量正常`,
        description: `在库 ${metricNumber(record.on_hand_qty)}${unit}，已预留 ${metricNumber(record.reserved_qty)}${unit}，可用 ${metricNumber(record.available_qty)}${unit}；其中 30 天内临期 ${metricNumber(record.expiring_30d_qty)}${unit}。`,
        metric: `可用库存：${metricNumber(record.available_qty)}${unit}`,
      };
    }
    case "get_logistics_delay_risk": {
      const notShipped = value(record, "logistics_status") === "NOT_SHIPPED";
      return {
        title: notShipped
          ? `订单 ${value(record, "order_no")} 尚未创建发运`
          : `订单 ${value(record, "order_no")} 存在物流时效风险`,
        description: `${value(record, "customer_name")}仍有 ${metricNumber(record.open_qty)}${unit}未交付，要求交期 ${formatDate(value(record, "requested_delivery_date"))}，当前逾期 ${metricNumber(record.days_overdue)} 天。`,
        metric: `未交数量：${metricNumber(record.open_qty)}${unit}`,
      };
    }
    case "get_customer_credit_exposure":
      return {
        title: `${value(record, "customer_name", value(record, "customer_code"))}存在信用敞口`,
        description: `信用额度 ${metricNumber(record.credit_limit)} 元，预计敞口 ${metricNumber(record.projected_exposure)} 元，逾期应收 ${metricNumber(record.overdue_receivable)} 元。`,
        metric: `超限金额：${metricNumber(record.amount_over_limit)} 元`,
      };
    case "get_purchase_arrival_risk":
      return {
        title: `采购单 ${value(record, "purchase_order_no")} 到货可能晚于业务需要`,
        description: `${value(record, "item_name", value(record, "item_code"))}预计 ${formatDate(value(record, "expected_delivery_date"))} 到货，比要求日期晚 ${metricNumber(record.days_after_required)} 天。`,
        metric: `预计延迟：${metricNumber(record.days_after_required)} 天`,
      };
    case "get_expiring_inventory":
      return {
        title: `批次 ${value(record, "lot_no")} 将在 ${metricNumber(record.days_to_expiry)} 天后到期`,
        description: `${value(record, "item_name", value(record, "item_code"))}可用 ${metricNumber(record.available_qty)}${unit}，到期日 ${formatDate(value(record, "expiry_date"))}。`,
        metric: `临期库存：${metricNumber(record.available_qty)}${unit}`,
      };
    case "calculate_production_requirements":
      return {
        title: `${value(record, "component_item_name", value(record, "component_item_code"))}存在生产物料缺口`,
        description: `含损耗需求 ${metricNumber(record.required_with_waste_qty)}${unit}，当前可用 ${metricNumber(record.available_qty)}${unit}。`,
        metric: `物料缺口：${metricNumber(record.shortage_qty)}${unit}`,
      };
    case "get_quality_batch_risk":
      return {
        title: `生产批次 ${value(record, "production_batch_no")} 出现集中质量投诉`,
        description: `数据库记录投诉 ${metricNumber(record.complaint_count)} 条，其中高严重度 ${metricNumber(record.high_severity_count)} 条。`,
        metric: `投诉数量：${metricNumber(record.complaint_count)} 条`,
      };
    case "get_sales_trend":
      return {
        title: `${value(record, "period_name") === "CURRENT" ? "本期" : "上期"}销售与履约情况`,
        description: `销售额 ${metricNumber(record.sales_amount)} 元，已发货 ${metricNumber(record.shipped_amount)} 元，未发货 ${metricNumber(record.open_amount)} 元，共 ${metricNumber(record.order_count)} 个订单。`,
        metric: `销售额：${metricNumber(record.sales_amount)} 元`,
      };
    default:
      return null;
  }
}

export function presentFinding(
  finding: GroundedFinding,
  observations: ToolObservation[],
): FindingPresentation {
  const source = findSourceRecord(finding.evidence_numbers, observations);
  const sourceRecord = source?.record ?? null;
  const toolPresentation = source
    ? presentToolRecord(source.toolName, source.record)
    : null;
  const [fallbackTitle, ...fallbackBody] = finding.statement.split("：");
  const fallbackDescription = fallbackBody.join("：").split("；指标 ")[0];
  const title = String(toolPresentation?.title ?? sourceRecord?.title ?? fallbackTitle ?? "经营异常");
  const description = formatBusinessText(
    String(toolPresentation?.description ?? sourceRecord?.description ?? fallbackDescription ?? finding.statement),
  );

  const metricName = sourceRecord?.metric_name ? String(sourceRecord.metric_name) : null;
  const metricUnit = sourceRecord?.metric_unit ? String(sourceRecord.metric_unit) : null;
  const unit = metricUnit ? (UNIT_LABEL[metricUnit] ?? metricUnit) : "";
  const metric = toolPresentation?.metric ?? (metricName
    ? `${METRIC_LABEL[metricName] ?? "关键指标"}：${metricNumber(sourceRecord?.metric_value)}${unit}` +
      (sourceRecord?.threshold_value === null || sourceRecord?.threshold_value === undefined
        ? ""
        : `（参考值 ${metricNumber(sourceRecord.threshold_value)}${unit}）`)
    : null);

  return {
    title: formatBusinessText(title),
    description,
    metric,
    severity: SEVERITY_LABEL[finding.severity] ?? finding.severity,
  };
}
