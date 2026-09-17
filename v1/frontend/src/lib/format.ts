import type { MissionPriority, MissionStatus, RiskLevel } from "@/api/types";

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
  PLANNING: { label: "规划中", tone: "info", running: true },
  INVESTIGATING: { label: "调查中", tone: "info", running: true },
  EXECUTING: { label: "执行中", tone: "warn", running: true },
  VERIFYING: { label: "复验中", tone: "warn", running: true },
  ACTION_PENDING: { label: "待审批", tone: "risk", running: false },
  COMPLETED: { label: "已交付", tone: "ok", running: false },
  PARTIAL: { label: "部分完成", tone: "warn", running: false },
  FAILED: { label: "已失败", tone: "danger", running: false },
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

export const DOMAIN_LABEL: Record<string, string> = {
  ORDER: "订单履约",
  INVENTORY: "库存",
  SUPPLY: "供应链",
  LOGISTICS: "物流",
  SALES: "销售",
  FINANCE: "财务",
  QUALITY: "质量",
  PRODUCTION: "生产",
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
      return "border-signal-ok/30 bg-signal-ok/10 text-signal-ok";
    case "info":
      return "border-signal-info/30 bg-signal-info/10 text-signal-info";
    case "warn":
      return "border-signal-warn/30 bg-signal-warn/10 text-signal-warn";
    case "risk":
      return "border-signal-risk/30 bg-signal-risk/10 text-signal-risk";
    case "danger":
      return "border-signal-danger/30 bg-signal-danger/10 text-signal-danger";
    default:
      return "border-white/10 bg-white/[0.04] text-mist-300";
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
      return "bg-mist-300/60";
  }
}
