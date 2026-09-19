import type {
  AgentInvestigationResult,
  AgentPlan,
  DashboardSummary,
  EvidenceView,
  MissionRead,
  MissionStatus,
  ModelUsageRun,
  ModelUsageSummary,
  MonitoringRunRecord,
  SuccessCriterion,
  SystemCapabilities,
  TimelineEvent,
} from "./types";

/**
 * 演示数据：数值全部取自 v1/database/init/002_seed_data.sql 的模拟企业事实，
 * 不含任何真实企业数据。用于后端未启动时的路演兜底通道。
 *
 * 关键事实（种子数据可复现）：可颂需求 300 箱、全仓可用 160 箱、缺口 140 箱；
 * 杭州仓 LOT-CRO-HZ-20260330 有 90 箱 12 天后到期；黄油仅 45 KG；
 * 星港咖啡逾期应收 230,000 元，新订单 124,000 元使敞口达到 354,000 元，超额度 54,000 元；
 * B-DAN-20260820-A 批次七日内 3 条未关闭投诉。
 */

export const DEMO_SESSION_ID = "CONV-20260916-DEMO-001";

export const DEMO_QUESTION =
  "星港咖啡的急单可能有风险。请在尽量按期交付、减少临期报损且不突破信用政策的前提下，今天形成并推进一个可执行方案。调拨和信用放行必须审批。";

export const DEMO_CAPABILITIES: SystemCapabilities = {
  api_version: "0.3.0",
  agent_mode: "FIXTURE",
  provider_name: "fixture",
  model_name: "fixture-order-investigation-v1",
  tools: [
    {
      name: "find_customer_orders",
      purpose: "按客户名称、客户编码或订单号查找客户及相关订单，返回后续调查所需的规范编码。",
      input_schema: { query: "string", limit: "integer 1..20" },
    },
    {
      name: "get_order_fulfillment_risk",
      purpose: "查询订单行未交数量、可用库存、缺口、客户和要求交期。",
      input_schema: { order_no: "string" },
    },
    {
      name: "get_inventory_availability",
      purpose: "查询商品或原料的在库、预留、安全库存、可用和临期数量。",
      input_schema: { item_code: "string" },
    },
    {
      name: "get_expiring_inventory",
      purpose: "查询指定天数内临期的可用库存批次。",
      input_schema: { item_code: "string|null", within_days: "integer 1..30" },
    },
    {
      name: "calculate_production_requirements",
      purpose: "按 BOM 计算补产所需原料、损耗后需求和物料缺口。",
      input_schema: { product_item_code: "string", production_qty: "number>0" },
    },
    {
      name: "get_purchase_arrival_risk",
      purpose: "比较未完成采购的预计到货日和业务要求日期。",
      input_schema: { item_code: "string", required_by_date: "YYYY-MM-DD" },
    },
    {
      name: "get_customer_credit_exposure",
      purpose: "查询客户信用额度、应收、逾期、未结订单和超限金额。",
      input_schema: { customer_code: "string" },
    },
    {
      name: "get_quality_batch_risk",
      purpose: "查询生产批次投诉严重度、受影响客户与发货、在库数量和质量状态。",
      input_schema: { production_batch_no: "string" },
    },
    {
      name: "get_quality_batch_impact",
      purpose: "追溯质量批次的投诉客户、发货单、库存批次、仓库和质量状态明细。",
      input_schema: { production_batch_no: "string" },
    },
    {
      name: "scan_operating_anomalies",
      purpose: "主动扫描订单、库存、供应链、物流、销售、财务和质量异常。",
      input_schema: { as_of_date: "YYYY-MM-DD|null", lookback_days: "integer 1..90" },
    },
    {
      name: "get_sales_trend",
      purpose: "比较本期和上期销售额、订单数、已发货和未发货金额。",
      input_schema: { as_of_date: "YYYY-MM-DD|null", window_days: "integer 7..90" },
    },
    {
      name: "get_logistics_delay_risk",
      purpose: "查询订单发运状态、未交数量和是否超过要求交付日期。",
      input_schema: { order_no: "string|null", as_of_date: "YYYY-MM-DD|null" },
    },
  ],
};

const EVIDENCE_CRITERIA: SuccessCriterion[] = [
  {
    key: "evidence_coverage",
    description: "所有关键经营结论均由本次数据库工具证据支持",
    metric: "evidence_coverage",
    operator: "EQ",
    target: 1,
  },
];

const USER_CONSTRAINTS: MissionRead["constraints"] = [
  {
    key: "data_grounding",
    description: "所有当前经营事实必须由本次数据库工具证据支持",
    constraint_type: "EVIDENCE",
    value: "REQUIRED",
  },
  {
    key: "conversation_context_only",
    description: "历史对话只用于理解指代，不能替代当前数据查询",
    constraint_type: "MEMORY",
    value: "REFERENCE_ONLY",
  },
  {
    key: "read_only",
    description: "问答过程只读，不执行任何业务写操作",
    constraint_type: "PERMISSION",
    value: "READ_ONLY",
  },
];

export function buildDemoMission(args: {
  missionId: number;
  missionNo: string;
  question: string;
  submittedAt: number;
  sessionId: string | null;
}): MissionRead {
  const created = new Date(args.submittedAt).toISOString();
  return {
    mission_id: args.missionId,
    mission_no: args.missionNo,
    source_type: "USER",
    source_text: args.question,
    title: args.question.length >= 3 ? args.question.slice(0, 80) : "经营问答",
    objective: {
      goal: args.question,
      conversation: args.sessionId,
    },
    constraints: USER_CONSTRAINTS,
    success_criteria: EVIDENCE_CRITERIA,
    priority: "MEDIUM",
    mission_status: "PLANNING",
    current_plan_version: 1,
    created_at: created,
    updated_at: created,
  };
}

export interface DemoMissionSeed {
  mission: MissionRead;
  question: string;
  submittedAt: number;
  run?: {
    agent_run_id: number;
    model_call_count: number;
    input_tokens: number;
    output_tokens: number;
    model_latency_ms: number;
    started_at: string;
  };
}

const MINUTE = 60_000;

function historyMission(
  args: {
    missionId: number;
    missionNo: string;
    title: string;
    question: string;
    status: MissionStatus;
    minutesAgo: number;
    planVersion: number;
    priority: MissionRead["priority"];
    sourceType?: MissionRead["source_type"];
    run?: DemoMissionSeed["run"];
  },
): DemoMissionSeed {
  const submittedAt = Date.now() - args.minutesAgo * MINUTE;
  const created = new Date(submittedAt).toISOString();
  const mission: MissionRead = {
    mission_id: args.missionId,
    mission_no: args.missionNo,
    source_type: args.sourceType ?? "USER",
    source_text: args.question,
    title: args.title,
    objective: { goal: args.question },
    constraints:
      args.sourceType === "MONITOR"
        ? [
            {
              key: "data_grounding",
              description: "每项事实结论必须引用本次工具调用产生的数据库证据",
              constraint_type: "EVIDENCE",
              value: "REQUIRED",
            },
            {
              key: "read_only",
              description: "本次体检只读，不执行任何业务写操作",
              constraint_type: "PERMISSION",
              value: "READ_ONLY",
            },
          ]
        : USER_CONSTRAINTS,
    success_criteria: EVIDENCE_CRITERIA,
    priority: args.priority,
    mission_status: args.status,
    current_plan_version: args.planVersion,
    created_at: created,
    updated_at: new Date(
      submittedAt + Math.min(18 * MINUTE, 1000 * 60 * 4),
    ).toISOString(),
  };
  return { mission, question: args.question, submittedAt, run: args.run };
}

export function buildHistoricalMissions(): DemoMissionSeed[] {
  return [
    historyMission({
      missionId: 31,
      missionNo: "MSN-20260916-0007",
      title: "星港咖啡急单风险处置",
      question: DEMO_QUESTION,
      status: "ACTION_PENDING",
      minutesAgo: 186,
      planVersion: 2,
      priority: "HIGH",
      run: {
        agent_run_id: 51,
        model_call_count: 8,
        input_tokens: 21480,
        output_tokens: 3960,
        model_latency_ms: 31240,
        started_at: new Date(Date.now() - 185 * MINUTE).toISOString(),
      },
    }),
    historyMission({
      missionId: 32,
      missionNo: "MSN-20260916-0006",
      title: "经营助手增量巡查",
      question:
        "以模拟业务日期为基准，对最近 1 天的订单、库存、供应链、物流、销售、财务和质量数据进行增量巡查。",
      status: "ACTION_PENDING",
      minutesAgo: 62,
      planVersion: 1,
      priority: "HIGH",
      sourceType: "MONITOR",
      run: {
        agent_run_id: 52,
        model_call_count: 6,
        input_tokens: 17830,
        output_tokens: 3180,
        model_latency_ms: 24680,
        started_at: new Date(Date.now() - 61 * MINUTE).toISOString(),
      },
    }),
    historyMission({
      missionId: 33,
      missionNo: "MSN-20260915-0005",
      title: "莓果丹麦批次投诉影响追溯",
      question:
        "B-DAN-20260820-A 批次七日内出现三条未关闭投诉，请追溯受影响客户与库存范围，并给出隔离建议。",
      status: "COMPLETED",
      minutesAgo: 980,
      planVersion: 2,
      priority: "CRITICAL",
      run: {
        agent_run_id: 53,
        model_call_count: 7,
        input_tokens: 19260,
        output_tokens: 3420,
        model_latency_ms: 27910,
        started_at: new Date(Date.now() - 979 * MINUTE).toISOString(),
      },
    }),
    historyMission({
      missionId: 34,
      missionNo: "MSN-20260915-0004",
      title: "黄油补货到货风险确认",
      question: "为追加生产 140 箱可颂，无盐黄油的补货能否在客户要求交期前到货？",
      status: "PARTIAL",
      minutesAgo: 1180,
      planVersion: 1,
      priority: "MEDIUM",
      run: {
        agent_run_id: 54,
        model_call_count: 4,
        input_tokens: 11240,
        output_tokens: 1980,
        model_latency_ms: 16220,
        started_at: new Date(Date.now() - 1179 * MINUTE).toISOString(),
      },
    }),
    historyMission({
      missionId: 35,
      missionNo: "MSN-20260914-0003",
      title: "近 30 天销售与发货趋势对比",
      question: "对比最近 30 天与上一周期的销售额、订单数和未发货金额。",
      status: "COMPLETED",
      minutesAgo: 2600,
      planVersion: 1,
      priority: "LOW",
      run: {
        agent_run_id: 55,
        model_call_count: 3,
        input_tokens: 8640,
        output_tokens: 1520,
        model_latency_ms: 11040,
        started_at: new Date(Date.now() - 2599 * MINUTE).toISOString(),
      },
    }),
  ];
}

/* ------------------------------------------------------------------- 计划 */

const PLAN_V1_STEPS: AgentPlan["steps"] = [
  {
    step_key: "order_risk",
    step_type: "QUERY",
    title: "核对订单未交数量与可用库存缺口",
    description:
      "读取 SO-20260916-001 的未交数量，并按商品汇总两个仓库的可用库存，得到履约缺口。",
    depends_on: [],
    tool_name: "get_order_fulfillment_risk",
    tool_input: { order_no: "SO-20260916-001" },
    expected_output: { shortage_qty: "number", available_qty: "number" },
  },
  {
    step_key: "expiring_scan",
    step_type: "QUERY",
    title: "扫描 30 天内临期可动用库存",
    description: "识别可在交付中优先消耗的临期批次，减少报损同时补充可用量。",
    depends_on: ["order_risk"],
    tool_name: "get_expiring_inventory",
    tool_input: { item_code: "FG-CROISSANT-60", within_days: 30 },
    expected_output: { expiring_lots: "array" },
  },
  {
    step_key: "production_need",
    step_type: "CALCULATE",
    title: "按 BOM 计算追加生产的物料缺口",
    description: "将缺口数量折算为原料需求，判断是否具备追加生产条件。",
    depends_on: ["order_risk"],
    tool_name: "calculate_production_requirements",
    tool_input: { product_item_code: "FG-CROISSANT-60", production_qty: 140 },
    expected_output: { material_shortage: "array" },
  },
  {
    step_key: "purchase_eta",
    step_type: "QUERY",
    title: "确认关键原料采购到货日期",
    description: "比较未完成采购的预计到货日与客户要求交期。",
    depends_on: ["production_need"],
    tool_name: "get_purchase_arrival_risk",
    tool_input: { item_code: "RM-BUTTER", required_by_date: "2026-09-19" },
    expected_output: { days_after_required: "integer" },
  },
  {
    step_key: "credit_check",
    step_type: "QUERY",
    title: "核算客户信用敞口与超限金额",
    description: "结合逾期应收与在途订单，计算信用额度占用和超限金额。",
    depends_on: ["order_risk"],
    tool_name: "get_customer_credit_exposure",
    tool_input: { customer_code: "CUS-001" },
    expected_output: { amount_over_limit: "number" },
  },
  {
    step_key: "logistics_check",
    step_type: "QUERY",
    title: "核对发运状态与逾期天数",
    description: "确认相关订单当前发运状态，避免把物流因素误判为库存问题。",
    depends_on: ["order_risk"],
    tool_name: "get_logistics_delay_risk",
    tool_input: { order_no: "SO-20260916-001" },
    expected_output: { days_overdue: "integer" },
  },
];

const PLAN_V2_STEPS: AgentPlan["steps"] = [
  PLAN_V1_STEPS[0],
  PLAN_V1_STEPS[1],
  PLAN_V1_STEPS[2],
  PLAN_V1_STEPS[3],
  PLAN_V1_STEPS[4],
  {
    step_key: "option_compare",
    step_type: "DECIDE",
    title: "比较部分交付、跨仓调拨、追加生产与条件放行",
    description:
      "在库存不可为负、质量状态、交付时间和信用政策的硬约束下筛选可行组合，并比较交付率、临期损失、资金敞口与执行成本。",
    depends_on: ["expiring_scan", "production_need", "purchase_eta", "credit_check"],
    tool_name: "compare_action_scenarios",
    tool_input: { order_no: "SO-20260916-001", include_expiring_stock: true },
    expected_output: { pareto_candidates: "array" },
  },
  {
    step_key: "risk_gate",
    step_type: "APPROVE",
    title: "风险门控并生成审批单",
    description: "对候选方案计算标准化风险，确定自主等级；调拨与信用放行提交人工审批。",
    depends_on: ["option_compare"],
    tool_name: "submit_approval_request",
    tool_input: { action_type: "WAREHOUSE_TRANSFER_DRAFT" },
    expected_output: { risk_level: "L0..L3" },
  },
  {
    step_key: "verify",
    step_type: "VERIFY",
    title: "重新读取数据验证缺口与敞口收敛",
    description: "执行批准动作后重新查询缺货量、临期库存与信用敞口，对照成功标准判定。",
    depends_on: ["risk_gate"],
    tool_name: "verify_business_outcome",
    tool_input: { order_no: "SO-20260916-001" },
    expected_output: { verified: "boolean" },
  },
];

export function buildDemoPlan(mission: MissionRead): AgentPlan {
  const version = mission.current_plan_version;
  if (version >= 2) {
    return {
      summary:
        "以证据链为准收敛调查范围：订单缺口来自可用库存不足而非物流延误；追加生产受黄油约束不可行；信用敞口已超额度，因此方案必须在硬约束内组合“临期库存优先 + 部分交付 + 条件放行”，并提交调拨与信用放行审批。",
      change_reason:
        "新证据出现：黄油可用量仅 45 KG 且已批准采购预计晚于客户要求交期，追加生产方案不可执行；同时信用敞口测算超过客户额度 54,000 元。原计划中的纯补产路径被排除，改为约束感知的多方案比较。",
      steps: PLAN_V2_STEPS,
    };
  }
  return {
    summary:
      "先量化订单缺口，再分别检查库存、生产、采购、信用与物流五条可能路径，确认约束后再进入方案比较。当前仅完成订单与库存量化，尚不选择具体动作。",
    change_reason: null,
    steps: PLAN_V1_STEPS,
  };
}

/* --------------------------------------------------------------- 调查结果 */

function decimal(value: number | string, digits = 2): string {
  const num = typeof value === "number" ? value : Number(value);
  return num.toFixed(digits);
}

export function buildDemoResult(
  mission: MissionRead,
  planVersion: number,
): AgentInvestigationResult {
  const plan = buildDemoPlan({ ...mission, current_plan_version: planVersion });
  const base = mission.mission_no.endsWith("0006") ? "monitor" : "order";
  const isQuality = mission.mission_no.endsWith("0005");

  const findings: AgentInvestigationResult["answer"]["findings"] = isQuality
    ? [
        {
          domain: "QUALITY",
          severity: "HIGH",
          statement:
            "B-DAN-20260820-A 批次在 7 日内出现 3 条未关闭投诉，其中 1 条为高严重度，涉及 3 家客户与 3 张发货单。",
          evidence_numbers: ["EV-DEMO-1001"],
          recommended_action: "对批次启动复检，并在复检结束前冻结对应库存批次。",
        },
        {
          domain: "INVENTORY",
          severity: "HIGH",
          statement:
            "该批次对应库存分布在杭州仓 120 箱与苏州仓 90 箱（其中 40 箱已预留），质量状态仍为 AVAILABLE，未与正常批次隔离。",
          evidence_numbers: ["EV-DEMO-1002"],
          recommended_action: "先冻结杭州仓 LOT-DAN-HZ-20260820 全部可用量，再评估苏州仓预留部分。",
        },
        {
          domain: "ORDER",
          severity: "MEDIUM",
          statement:
            "受影响发货单 SHP-20260902-002、SHP-20260905-003 已交付，退货风险需与客户确认后单独评估。",
          evidence_numbers: ["EV-DEMO-1003"],
          recommended_action: "生成客户沟通草稿与复检工单，等待质量部审批后执行。",
        },
      ]
    : base === "monitor"
      ? [
          {
            domain: "ORDER",
            severity: "HIGH",
            statement:
              "SO-20260916-001 需要 300 箱可颂，全部仓库可用库存仅 160 箱，履约缺口 140 箱。",
            evidence_numbers: ["EV-DEMO-0001"],
            recommended_action: "优先消耗临期可用库存并评估跨仓调拨。",
          },
          {
            domain: "INVENTORY",
            severity: "MEDIUM",
            statement:
              "杭州仓 LOT-CRO-HZ-20260330 有 90 箱在 12 天后到期，若不优先动用将形成临期报损。",
            evidence_numbers: ["EV-DEMO-0003"],
            recommended_action: "将临期批次纳入交付优先序列。",
          },
          {
            domain: "SUPPLY",
            severity: "HIGH",
            statement:
              "追加生产 140 箱可颂需要 112 KG 黄油，当前可用仅 45 KG，缺口 67 KG；已批准采购预计 2026-09-23 到货，晚于客户要求交期 4 天。",
            evidence_numbers: ["EV-DEMO-0004"],
            recommended_action: "放弃纯追加生产路径，改为部分交付与条件放行组合。",
          },
          {
            domain: "FINANCE",
            severity: "HIGH",
            statement:
              "客户已有 230,000 元逾期应收，加入新订单后信用敞口达到 354,000 元，超出 300,000 元额度 54,000 元。",
            evidence_numbers: ["EV-DEMO-0005"],
            recommended_action: "先回收部分逾期款，再按释放比例提交信用放行审批。",
          },
        ]
      : [
          {
            domain: "ORDER",
            severity: "HIGH",
            statement:
              "订单包含 300 箱可颂与 100 箱莓果丹麦，可颂缺口 140 箱，莓果丹麦可全额满足。",
            evidence_numbers: ["EV-DEMO-0001"],
            recommended_action: "对可颂执行部分交付，莓果丹麦按原交期发货。",
          },
          {
            domain: "INVENTORY",
            severity: "MEDIUM",
            statement:
              "全部仓库可颂可用 160 箱（苏州 70 箱、杭州 90 箱），其中杭州 90 箱在 12 天后到期。",
            evidence_numbers: ["EV-DEMO-0002", "EV-DEMO-0003"],
            recommended_action: "优先调拨杭州临期库存，同时避免形成新的临期敞口。",
          },
          {
            domain: "SUPPLY",
            severity: "HIGH",
            statement:
              "追加生产路径被黄油约束否决：需求 112 KG、可用 45 KG，在途采购晚于交期。",
            evidence_numbers: ["EV-DEMO-0004"],
            recommended_action: "记录生产不可行结论，不再重复尝试补产。",
          },
          {
            domain: "FINANCE",
            severity: "HIGH",
            statement:
              "信用敞口 354,000 元已超额度 54,000 元，按信用政策不可直接全额放行订单。",
            evidence_numbers: ["EV-DEMO-0005"],
            recommended_action: "提交“收回欠款后按比例释放”的信用放行审批。",
          },
          {
            domain: "QUALITY",
            severity: "MEDIUM",
            statement:
              "同批次 B-DAN-20260820-A 另有 3 条未关闭投诉，与本订单的莓果丹麦行共用批次，需在交付前确认质量状态。",
            evidence_numbers: ["EV-DEMO-0006"],
            recommended_action: "在方案中排除该批次可用量，避免放行风险扩大。",
          },
        ];

  const portfolio = isQuality
    ? {
        candidates: [
          {
            solution_key: "freeze_and_reinspect",
            title: "冻结批次并当日复检",
            summary: "立即冻结杭州仓该批次可用量，生成复检工单，复检结论出具前不得发货。",
            actions: [
              {
                action_type: "INVENTORY_HOLD_DRAFT" as const,
                title: "冻结 LOT-DAN-HZ-20260820",
                description: "冻结杭州仓该批次 120 箱可用库存，保留台账可追溯。",
                expected_effect: "阻断风险批次继续流向客户",
                evidence_numbers: ["EV-DEMO-1002"],
              },
              {
                action_type: "QUALITY_REINSPECTION_DRAFT" as const,
                title: "生成批次复检工单",
                description: "按成品检验标准安排当日复检并记录缺陷率。",
                expected_effect: "当日取得复检结论，缩短冻结窗口",
                evidence_numbers: ["EV-DEMO-1001"],
              },
            ],
            advantages: ["风险阻断最快", "不占用额外资金", "审计链条完整"],
            tradeoffs: ["杭州仓短期可发货量下降 120 箱"],
          },
          {
            solution_key: "recheck_with_customer_notice",
            title: "复检并同步客户沟通",
            summary: "在冻结与复检之外，主动向 3 家受影响客户生成沟通草稿，稳定客情。",
            actions: [
              {
                action_type: "QUALITY_REINSPECTION_DRAFT" as const,
                title: "复检并出具报告",
                description: "复检后 4 小时内出具结论并归档证据。",
                expected_effect: "结论可对外引用",
                evidence_numbers: ["EV-DEMO-1001"],
              },
              {
                action_type: "CUSTOMER_NOTIFICATION_DRAFT" as const,
                title: "客户沟通草稿",
                description: "生成面向已交付客户的说明与退换货预案。",
                expected_effect: "降低投诉升级概率",
                evidence_numbers: ["EV-DEMO-1003"],
              },
            ],
            advantages: ["兼顾风险与客情", "沟通口径统一"],
            tradeoffs: ["需要额外人工确认沟通内容"],
          },
        ],
        recommended_solution_key: "freeze_and_reinspect",
        recommendation_reason:
          "先以最小动作阻断风险，再根据复检结论决定是否需要扩大冻结范围或补发；沟通动作在结论明确后执行，避免不准确信息外流。",
      }
    : {
        candidates: [
          {
            solution_key: "expiring_transfer_partial",
            title: "临期库存优先 + 部分交付 + 欠款后释放",
            summary:
              "使用杭州仓临期可颂 90 箱与苏州仓可用库存完成 160 箱交付，剩余 140 箱转为部分交付；先收回逾期款，再按比例释放剩余订单。",
            actions: [
              {
                action_type: "WAREHOUSE_TRANSFER_DRAFT" as const,
                title: "杭州仓至苏州仓临期可颂调拨",
                description: "将 LOT-CRO-HZ-20260330 的 90 箱调拨至苏州仓并入本订单交付序列。",
                expected_effect: "减少临期报损 90 箱并提升当期交付量",
                evidence_numbers: ["EV-DEMO-0003"],
              },
              {
                action_type: "PARTIAL_FULFILLMENT_DRAFT" as const,
                title: "可颂部分交付 160 箱",
                description: "按现有可用量先交付可颂 160 箱，莓果丹麦 100 箱按原交期执行。",
                expected_effect: "交付率由 0% 提升至 40%",
                evidence_numbers: ["EV-DEMO-0001"],
              },
              {
                action_type: "REQUEST_PAYMENT" as const,
                title: "催收逾期应收",
                description: "向客户发起到期账款催收，目标回收 120,000 元。",
                expected_effect: "信用敞口降至额度以内",
                evidence_numbers: ["EV-DEMO-0005"],
              },
            ],
            advantages: [
              "同时改善交付率与临期损失",
              "不违反信用政策",
              "全部动作可审计、可复算",
            ],
            tradeoffs: ["仍有 140 箱缺口需二次排产", "依赖客户回款进度"],
          },
          {
            solution_key: "cross_warehouse_only",
            title: "仅跨仓调拨补齐临期库存",
            summary: "只做杭州仓调拨，不追加生产、不做信用放行，缺口保持 140 箱。",
            actions: [
              {
                action_type: "WAREHOUSE_TRANSFER_DRAFT" as const,
                title: "临期库存调拨",
                description: "调拨 90 箱临期可颂补充交付序列。",
                expected_effect: "减少临期报损",
                evidence_numbers: ["EV-DEMO-0003"],
              },
              {
                action_type: "CUSTOMER_NOTIFICATION_DRAFT" as const,
                title: "缺口沟通草稿",
                description: "就 140 箱缺口与客户协商后续交期。",
                expected_effect: "降低违约沟通成本",
                evidence_numbers: ["EV-DEMO-0001"],
              },
            ],
            advantages: ["单点动作、风险最低", "无需财务审批"],
            tradeoffs: ["交付率提升有限", "未解决信用敞口问题"],
          },
          {
            solution_key: "expedite_production",
            title: "追加生产补足缺口",
            summary: "为缺口 140 箱安排追加生产，需先解决黄油短缺与采购到货晚于交期的问题。",
            actions: [
              {
                action_type: "PRODUCTION_PLAN_DRAFT" as const,
                title: "追加生产排产草案",
                description: "按 BOM 排产 140 箱可颂，同时加急黄油采购。",
                expected_effect: "理论交付率可达 100%",
                evidence_numbers: ["EV-DEMO-0004"],
              },
            ],
            advantages: ["交付率最高"],
            tradeoffs: [
              "黄油缺口 67 KG，加急采购成本上升",
              "最早到货仍晚于客户要求交期 4 天",
              "超出信用额度，仍需额外放行",
            ],
          },
        ],
        recommended_solution_key: "expiring_transfer_partial",
        recommendation_reason:
          "该组合在库存、信用与质量硬约束内均可行：调拨 90 箱临期库存同时降低报损，部分交付保住当期交付率，逾期款回收后敞口回到额度以内，因此不需要突破信用政策。",
      };

  const riskAssessments: AgentInvestigationResult["risk_assessments"] =
    portfolio.candidates.map((candidate, index) => {
      const key = candidate.solution_key;
      const isTransfer = key === "expiring_transfer_partial" || key === "cross_warehouse_only";
      const isProduction = key === "expedite_production";
      const isHold = key === "freeze_and_reinspect" || key === "recheck_with_customer_notice";
      const riskScore = isProduction ? 0.78 : isHold ? 0.41 : isTransfer ? 0.46 : 0.24;
      const level = riskScore >= 0.7 ? "L3" : riskScore >= 0.4 ? "L2" : "L1";
      return {
        solution_key: key,
        risk_level: level,
        risk_score: decimal(riskScore),
        financial_impact_score: decimal(isProduction ? 0.62 : isTransfer ? 0.31 : 0.12),
        irreversibility_score: decimal(isHold ? 0.18 : isTransfer ? 0.34 : 0.08),
        permission_sensitivity_score: decimal(isProduction ? 0.86 : isHold ? 0.55 : 0.44),
        data_confidence: decimal(0.92 - index * 0.03),
        decision:
          level === "L3"
            ? "REQUIRE_DUAL_APPROVAL"
            : level === "L2"
              ? "REQUIRE_APPROVAL"
              : "DRAFT_ONLY",
        matched_rules:
          level === "L3"
            ? ["HIGH_FINANCIAL_IMPACT", "CREDIT_POLICY_NOT_BYPASSABLE", "PROCUREMENT_COMMITMENT"]
            : level === "L2"
              ? ["CROSS_WAREHOUSE_TRANSFER", "CREDIT_RELEASE_REQUIRES_APPROVAL"]
              : ["QUALITY_HOLD_INTERNAL_ONLY"],
        decision_reason:
          level === "L3"
            ? "涉及加急采购与超出信用额度的资金承诺，且不可逆性高，必须双人审批；模型不得绕过策略。"
            : level === "L2"
              ? "涉及跨仓库存调拨与客户信用放行，按权限策略必须单人审批后执行。"
              : "仅生成内部草稿，不产生对外业务承诺，允许 L0/L1 自主执行。",
      };
    });

  return {
    mission_no: mission.mission_no,
    run_status: "SUCCEEDED",
    agent_mode: "FIXTURE",
    provider_name: DEMO_CAPABILITIES.provider_name,
    model_name: DEMO_CAPABILITIES.model_name,
    plan_version: planVersion,
    goal_spec: {
      objective: mission.title,
      question_type: "DECISION",
      solution_requirement: "REQUIRED",
      solution_reason: "任务明确要求形成并推进可执行的处理方案。",
      constraints: mission.constraints,
      success_criteria: mission.success_criteria,
      related_entities: isQuality
        ? ["B-DAN-20260820-A", "LOT-DAN-HZ-20260820", "QI-20260820-003"]
        : ["SO-20260916-001", "CUS-001", "FG-CROISSANT-60", "RM-BUTTER"],
      ambiguities: isQuality
        ? ["复检范围是否包含苏州仓预留量", "是否需要追溯已交付客户的退换货"]
        : ["客户可接受的缺货比例", "逾期款可回收金额与时间"],
    },
    plan,
    observations: [
      {
        step_key: "order_risk",
        tool_name: "get_order_fulfillment_risk",
        invocation_no: "INV-DEMO-0001",
        output: {
          order_no: "SO-20260916-001",
          customer_code: "CUS-001",
          requested_delivery_date: "2026-09-19",
          lines: [
            {
              item_code: "FG-CROISSANT-60",
              ordered_qty: 300,
              open_qty: 300,
              available_qty: 160,
              shortage_qty: 140,
            },
            {
              item_code: "FG-DANISH-BERRY",
              ordered_qty: 100,
              open_qty: 100,
              available_qty: 170,
              shortage_qty: 0,
            },
          ],
        },
      },
      {
        step_key: "expiring_scan",
        tool_name: "get_expiring_inventory",
        invocation_no: "INV-DEMO-0002",
        output: {
          records: [
            {
              lot_no: "LOT-CRO-HZ-20260330",
              warehouse_code: "WH-HZ",
              available_qty: 90,
              expiry_date: "2026-09-28",
              days_to_expiry: 12,
            },
          ],
        },
      },
      {
        step_key: "production_need",
        tool_name: "calculate_production_requirements",
        invocation_no: "INV-DEMO-0003",
        output: {
          production_qty: 140,
          records: [
            {
              component_item_code: "RM-BUTTER",
              component_item_name: "无盐黄油",
              required_with_waste_qty: 112,
              available_qty: 45,
              shortage_qty: 67,
            },
            {
              component_item_code: "RM-FLOUR-HG",
              component_item_name: "高筋面粉",
              required_with_waste_qty: 1142.4,
              available_qty: 1800,
              shortage_qty: 0,
            },
          ],
        },
      },
      {
        step_key: "credit_check",
        tool_name: "get_customer_credit_exposure",
        invocation_no: "INV-DEMO-0004",
        output: {
          customer_code: "CUS-001",
          credit_limit: 300000,
          outstanding_receivable: 230000,
          overdue_receivable: 230000,
          open_order_amount: 124000,
          projected_exposure: 354000,
          amount_over_limit: 54000,
        },
      },
      {
        step_key: "logistics_check",
        tool_name: "get_logistics_delay_risk",
        invocation_no: "INV-DEMO-0005",
        output: {
          order_no: "SO-20260916-001",
          requested_delivery_date: "2026-09-19",
          open_qty: 400,
          latest_shipment_status: "NOT_SHIPPED",
          days_overdue: 0,
          logistics_status: "ON_TIME",
        },
      },
    ],
    validation: {
      passed: true,
      evidence_coverage: 1,
      supported_claims: findings.length,
      total_claims: findings.length,
      missing_items: [],
      conflicts: [],
    },
    answer: {
      summary: isQuality
        ? "批次投诉已构成集中质量信号：3 条投诉集中在 B-DAN-20260820-A，涉及 3 家客户，库存在两个仓库仍为 AVAILABLE。建议先冻结杭州仓可用量并当日复检，再决定是否扩大隔离范围。"
        : "星港咖啡急单同时触发库存与信用两条硬约束：可颂缺口 140 箱，且客户信用敞口将超额度 54,000 元。追加生产受黄油短缺与采购到货期限制不可行，因此推荐“临期库存优先 + 部分交付 + 回款后按比例释放”的组合方案，调拨与信用放行提交审批。",
      findings,
      data_gaps: isQuality
        ? ["复检缺陷率尚未产生", "客户退换货诉求未确认"]
        : ["客户可接受的最晚二次交期未确认", "逾期款可回收金额未确认"],
      next_questions: isQuality
        ? ["复检结论出具后是否需要扩大冻结到苏州仓预留量？", "是否需要对已交付客户发起主动退换？"]
        : [
            "客户能否接受可颂分两次交付？",
            "若逾期款只能回收 8 万元，释放比例应如何调整？",
          ],
    },
    solution_portfolio: portfolio,
    risk_assessments: riskAssessments,
  };
}

/* ----------------------------------------------------------------- 时间线 */

export function buildDemoTimeline(
  mission: MissionRead,
  planVersion: number,
  completed: boolean,
): TimelineEvent[] {
  const created = Date.parse(mission.created_at);
  const runStart = created + 3_500;
  const events: TimelineEvent[] = [
    {
      event_id: `mission:${mission.mission_id}`,
      event_type: "MISSION_CREATED",
      title:
        mission.source_type === "MONITOR" ? "巡查规则生成经营任务" : "创建经营任务",
      status: mission.mission_status,
      occurred_at: new Date(created).toISOString(),
      details: { source_type: mission.source_type },
    },
    {
      event_id: `run:${mission.mission_id}`,
      event_type: "AGENT_RUN",
      title: `Agent 调查 · ${DEMO_CAPABILITIES.provider_name}`,
      status: completed ? "SUCCEEDED" : "RUNNING",
      occurred_at: new Date(runStart).toISOString(),
      details: {
        model_name: DEMO_CAPABILITIES.model_name,
        model_call_count: completed ? 8 : 3,
        input_tokens: completed ? 21480 : 6420,
        output_tokens: completed ? 3960 : 1180,
        model_latency_ms: completed ? 31240 : 9840,
        completed_at: completed
          ? new Date(runStart + 31_240).toISOString()
          : null,
      },
    },
  ];

  const plan = buildDemoPlan(mission);
  events.push({
    event_id: `plan:${mission.mission_id}:1`,
    event_type: "PLAN_CREATED",
    title: "生成调查计划 v1",
    status: planVersion >= 2 ? "SUPERSEDED" : "ACTIVE",
    occurred_at: new Date(runStart + 900).toISOString(),
    details: { summary: plan.summary, change_reason: null },
  });

  const v1Steps = buildDemoPlan({ ...mission, current_plan_version: 1 }).steps;
  v1Steps.forEach((step, index) => {
    const executed = completed || index < 3;
    events.push({
      event_id: `step:${mission.mission_id}:1:${step.step_key}`,
      event_type: "PLAN_STEP",
      title: step.title,
      status: executed ? "COMPLETED" : "READY",
      occurred_at: new Date(runStart + 1_200 + index * 900).toISOString(),
      details: {
        plan_version: 1,
        step_key: step.step_key,
        step_type: step.step_type,
        tool_name: step.tool_name,
      },
    });
    if (step.tool_name && executed) {
      events.push({
        event_id: `tool:${mission.mission_id}:1:${step.step_key}`,
        event_type: "TOOL_INVOCATION",
        title: `调用工具 · ${step.tool_name}`,
        status: "SUCCEEDED",
        occurred_at: new Date(runStart + 1_600 + index * 900).toISOString(),
        details: {
          invocation_no: `INV-DEMO-00${index + 1}`,
          duration_ms: 180 + index * 46,
          error_code: null,
          error_message: null,
        },
      });
    }
  });

  if (planVersion >= 2) {
    const replanAt = runStart + 12_000;
    events.push({
      event_id: `plan:${mission.mission_id}:2`,
      event_type: "PLAN_CREATED",
      title: "生成调查计划 v2",
      status: completed ? "COMPLETED" : "ACTIVE",
      occurred_at: new Date(replanAt).toISOString(),
      details: {
        summary: plan.summary,
        change_reason: plan.change_reason,
      },
    });
    const v2Steps = plan.steps.slice(5);
    v2Steps.forEach((step, index) => {
      const executed = completed || index === 0;
      events.push({
        event_id: `step:${mission.mission_id}:2:${step.step_key}`,
        event_type: "PLAN_STEP",
        title: step.title,
        status: executed ? "COMPLETED" : "READY",
        occurred_at: new Date(replanAt + 600 + index * 800).toISOString(),
        details: {
          plan_version: 2,
          step_key: step.step_key,
          step_type: step.step_type,
          tool_name: step.tool_name,
        },
      });
    });
  }

  if (completed) {
    const settledAt = runStart + 28_000;
    events.push(
      {
        event_id: `policy:${mission.mission_id}:1`,
        event_type: "POLICY_DECISION",
        title: "风险审查 · SOLUTION:expiring_transfer_partial",
        status: "REQUIRE_APPROVAL",
        occurred_at: new Date(settledAt).toISOString(),
        details: {
          risk_level: "L2",
          risk_score: "0.46",
          decision_reason: "涉及跨仓库存调拨与客户信用放行，必须单人审批后执行。",
        },
      },
      {
        event_id: `artifact:${mission.mission_id}:1`,
        event_type: "ARTIFACT_CREATED",
        title: "经营问题候选解决方案与风险评估",
        status: "DECISION_PACKAGE",
        occurred_at: new Date(settledAt + 900).toISOString(),
        details: {},
      },
    );
  }

  return events.sort(
    (a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at),
  );
}

/* ------------------------------------------------------------------- 证据 */

export function buildDemoEvidence(mission: MissionRead, limit: number): EvidenceView[] {
  const observedAt = new Date(Date.parse(mission.created_at) + 5_000).toISOString();
  const isQuality = mission.mission_no.endsWith("0005");
  const base: Omit<EvidenceView, "evidence_hash">[] = isQuality
    ? [
        {
          evidence_no: "EV-DEMO-1001",
          evidence_type: "QUALITY_METRIC",
          tool_name: "get_quality_batch_risk",
          source_system: "maixu_food.customer_complaints",
          source_reference: "B-DAN-20260820-A",
          observed_at: observedAt,
          confidence: "0.99",
          evidence_payload: {
            complaint_count: 3,
            high_severity_count: 1,
            first_complaint_date: "2026-09-10",
            latest_complaint_date: "2026-09-15",
            affected_customer_count: 3,
            affected_shipment_count: 3,
            affected_lot_count: 2,
            available_qty: 210,
          },
        },
        {
          evidence_no: "EV-DEMO-1002",
          evidence_type: "INVENTORY_METRIC",
          tool_name: "get_quality_batch_impact",
          source_system: "maixu_food.inventory_lots",
          source_reference: "LOT-DAN-HZ-20260820",
          observed_at: observedAt,
          confidence: "0.98",
          evidence_payload: {
            lot_no: "LOT-DAN-HZ-20260820",
            warehouse_code: "WH-HZ",
            quality_status: "AVAILABLE",
            on_hand_qty: 120,
            reserved_qty: 0,
            available_qty: 120,
          },
        },
        {
          evidence_no: "EV-DEMO-1003",
          evidence_type: "SHIPMENT_METRIC",
          tool_name: "get_quality_batch_impact",
          source_system: "maixu_food.shipments",
          source_reference: "SHP-20260902-002",
          observed_at: observedAt,
          confidence: "0.96",
          evidence_payload: {
            shipment_no: "SHP-20260902-002",
            customer_code: "CUS-003",
            customer_name: "江南烘焙经销",
            shipped_qty: 100,
            shipment_status: "DELIVERED",
          },
        },
      ]
    : [
        {
          evidence_no: "EV-DEMO-0001",
          evidence_type: "ORDER_METRIC",
          tool_name: "get_order_fulfillment_risk",
          source_system: "maixu_food.sales_order_items",
          source_reference: "SO-20260916-001",
          observed_at: observedAt,
          confidence: "0.99",
          evidence_payload: {
            item_code: "FG-CROISSANT-60",
            ordered_qty: 300,
            open_qty: 300,
            available_qty: 160,
            shortage_qty: 140,
          },
        },
        {
          evidence_no: "EV-DEMO-0002",
          evidence_type: "INVENTORY_METRIC",
          tool_name: "get_inventory_availability",
          source_system: "maixu_food.inventory_lots",
          source_reference: "FG-CROISSANT-60",
          observed_at: observedAt,
          confidence: "0.99",
          evidence_payload: {
            item_code: "FG-CROISSANT-60",
            on_hand_qty: 190,
            reserved_qty: 30,
            available_qty: 160,
            safety_stock_qty: 180,
            suzhou_available_qty: 70,
            hangzhou_available_qty: 90,
          },
        },
        {
          evidence_no: "EV-DEMO-0003",
          evidence_type: "EXPIRY_METRIC",
          tool_name: "get_expiring_inventory",
          source_system: "maixu_food.inventory_lots",
          source_reference: "LOT-CRO-HZ-20260330",
          observed_at: observedAt,
          confidence: "0.98",
          evidence_payload: {
            lot_no: "LOT-CRO-HZ-20260330",
            warehouse_code: "WH-HZ",
            available_qty: 90,
            expiry_date: "2026-09-28",
            days_to_expiry: 12,
            unit_cost: 218.0,
          },
        },
        {
          evidence_no: "EV-DEMO-0004",
          evidence_type: "MATERIAL_METRIC",
          tool_name: "calculate_production_requirements",
          source_system: "maixu_food.bill_of_materials",
          source_reference: "FG-CROISSANT-60",
          observed_at: observedAt,
          confidence: "0.97",
          evidence_payload: {
            component_item_code: "RM-BUTTER",
            component_item_name: "无盐黄油",
            quantity_per_unit: 0.8,
            waste_rate: 0.02,
            required_with_waste_qty: 112,
            available_qty: 45,
            shortage_qty: 67,
            pending_purchase_no: "PO-20260915-001",
            expected_delivery_date: "2026-09-23",
            required_by_date: "2026-09-19",
            days_after_required: 4,
          },
        },
        {
          evidence_no: "EV-DEMO-0005",
          evidence_type: "FINANCE_METRIC",
          tool_name: "get_customer_credit_exposure",
          source_system: "maixu_food.invoices",
          source_reference: "CUS-001",
          observed_at: observedAt,
          confidence: "0.99",
          evidence_payload: {
            customer_code: "CUS-001",
            customer_name: "星港咖啡连锁",
            credit_limit: 300000,
            outstanding_receivable: 230000,
            overdue_receivable: 230000,
            open_order_amount: 124000,
            projected_exposure: 354000,
            amount_over_limit: 54000,
            payment_terms_days: 30,
          },
        },
        {
          evidence_no: "EV-DEMO-0006",
          evidence_type: "QUALITY_METRIC",
          tool_name: "get_quality_batch_risk",
          source_system: "maixu_food.customer_complaints",
          source_reference: "B-DAN-20260820-A",
          observed_at: observedAt,
          confidence: "0.96",
          evidence_payload: {
            production_batch_no: "B-DAN-20260820-A",
            complaint_count: 3,
            high_severity_count: 1,
            available_qty: 210,
            inventory_quality_statuses: "AVAILABLE",
          },
        },
      ];

  return base.slice(0, limit).map((item) => ({
    ...item,
    evidence_hash: pseudoHash(`${mission.mission_no}:${item.evidence_no}`),
  }));
}

function pseudoHash(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  for (let index = 0; index < seed.length; index += 1) {
    const code = seed.charCodeAt(index);
    h1 = (h1 ^ code) * 0x01000193;
    h2 = (h2 + code * (index + 7)) ^ (h2 << 5);
  }
  const part = (value: number) =>
    (value >>> 0).toString(16).padStart(8, "0").repeat(4).slice(0, 64);
  return (part(h1) + part(h2)).slice(0, 64);
}

/* ------------------------------------------------------------- 巡查与用量 */

export function buildMonitoringRecords(limit: number): MonitoringRunRecord[] {
  const statuses = [
    { status: "SKIPPED_UNCHANGED", anomalies: 2, triggered: false, skip: "异常集合与上次一致，未重复调用模型" },
    { status: "SUCCEEDED", anomalies: 2, triggered: true, skip: null },
    { status: "SKIPPED_NO_ANOMALIES", anomalies: 0, triggered: false, skip: "SQL 预扫描未发现异常" },
    { status: "SKIPPED_UNCHANGED", anomalies: 2, triggered: false, skip: "异常集合与上次一致，未重复调用模型" },
    { status: "SUCCEEDED", anomalies: 3, triggered: true, skip: null },
    { status: "FAILED", anomalies: 0, triggered: false, skip: null },
  ];
  return statuses.slice(0, limit).map((item, index) => {
    const startedAt = Date.now() - (index * 61 + 3) * 60_000;
    const iso = new Date(startedAt).toISOString();
    return {
      monitoring_run_id: 900 - index,
      job_key: "operating_scan",
      status: item.status as MonitoringRunRecord["status"],
      mission_no: item.triggered
        ? `MSN-${new Date(startedAt)
            .toISOString()
            .slice(0, 10)
            .replace(/-/g, "")}-${String(40 - index).padStart(4, "0")}`
        : null,
      anomaly_count: item.anomalies,
      agent_triggered: item.triggered,
      anomaly_fingerprint: `ae-${(0x2f91c4d0 + index * 7919).toString(16)}`,
      started_at: iso,
      completed_at: new Date(startedAt + 2_400 + index * 130).toISOString(),
      error_message: item.status === "FAILED" ? "调度器连接数据库超时（已重试 1 次）" : null,
    } satisfies MonitoringRunRecord & { skip_reason?: string | null };
  });
}

export function buildUsageSummary(runs: ModelUsageRun[]): ModelUsageSummary {
  const totalInput = runs.reduce((sum, run) => sum + run.input_tokens, 0);
  const totalOutput = runs.reduce((sum, run) => sum + run.output_tokens, 0);
  const totalCalls = runs.reduce((sum, run) => sum + run.model_call_count, 0);
  const totalLatency = runs.reduce((sum, run) => sum + run.model_latency_ms, 0);
  return {
    total_runs: runs.length,
    succeeded_runs: runs.filter((run) => run.run_status === "SUCCEEDED").length,
    total_model_calls: totalCalls,
    total_input_tokens: totalInput,
    total_output_tokens: totalOutput,
    total_model_latency_ms: totalLatency,
    average_model_latency_ms: totalCalls ? (totalLatency / totalCalls).toFixed(0) : "0",
    total_estimated_cost: null,
    recent_runs: runs,
  };
}

/** 供首页 3D 场景使用的关键指标快照。 */
export function demoHeroMetrics(): {
  shortage: string;
  expiry: string;
  exposure: string;
  coverage: number;
  candidates: number;
} {
  return {
    shortage: "140 箱",
    expiry: "90 箱 / 12 天",
    exposure: "¥354,000 / 超限 ¥54,000",
    coverage: 1,
    candidates: 3,
  };
}

export function demoDashboardFallback(summary: Partial<DashboardSummary>): DashboardSummary {
  const historical = buildHistoricalMissions();
  const runs: ModelUsageRun[] = historical
    .filter((seed) => seed.run)
    .map((seed) => ({
      agent_run_id: seed.run!.agent_run_id,
      mission_no: seed.mission.mission_no,
      model_provider: DEMO_CAPABILITIES.provider_name,
      model_name: DEMO_CAPABILITIES.model_name,
      run_status: "SUCCEEDED",
      model_call_count: seed.run!.model_call_count,
      input_tokens: seed.run!.input_tokens,
      output_tokens: seed.run!.output_tokens,
      model_latency_ms: seed.run!.model_latency_ms,
      estimated_cost: null,
      started_at: seed.run!.started_at,
      completed_at: seed.run!.started_at,
    }));
  return {
    total_missions: summary.total_missions ?? historical.length,
    mission_status_counts:
      summary.mission_status_counts ??
      historical.reduce<Record<string, number>>((acc, seed) => {
        acc[seed.mission.mission_status] = (acc[seed.mission.mission_status] ?? 0) + 1;
        return acc;
      }, {}),
    active_conversations: summary.active_conversations ?? 1,
    open_anomalies: summary.open_anomalies ?? 2,
    latest_mission: summary.latest_mission ?? historical[0].mission,
    monitoring: summary.monitoring ?? {
      job_key: "operating_scan",
      enabled: false,
      interval_minutes: 60,
      lookback_days: 1,
      last_run_at: new Date(Date.now() - 62 * 60_000).toISOString(),
      next_run_at: null,
      last_status: "SKIPPED_UNCHANGED",
      last_mission_no: "MSN-20260916-0006",
      last_anomaly_fingerprint: "ae-2f91c4d0",
      last_anomaly_count: 2,
      consecutive_skips: 3,
      last_error: null,
    },
    model_usage: summary.model_usage ?? buildUsageSummary(runs),
  };
}
