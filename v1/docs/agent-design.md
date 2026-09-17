# 经营协调 Agent 详细设计

## 1. 设计目标

经营协调 Agent 是任务决策层，不是数据库、规则引擎或业务执行器。它负责把模糊经营目标转化为可验证计划，在受控工具范围内调查，依据新证据重规划，形成方案并推动审批，最后验证经营结果。

Agent 不允许：

- 生成并执行任意 SQL 或 Shell 命令；
- 直接修改订单、库存、财务和质量业务表；
- 把模型自然语言作为业务事实；
- 绕过风险策略和人工审批；
- 在证据不足时宣称任务完成。

### 会话短期记忆

`/api/v1/assistant/ask` 使用 `session_id` 串联连续问题。会话记忆保存最近消息、轮次、关联任务和证据编号，用于理解“这个订单”“那个客户”“继续分析”等指代。

历史回答不直接成为当前经营事实。每一轮都创建独立任务并重新调用数据库工具；历史消息只作为实体解析和任务延续上下文。上下文最多加载最近8条消息并限制字符数，避免无限增长。

## 2. 完整状态机

```mermaid
stateDiagram-v2
    [*] --> Understand
    Understand --> InitialPlan
    InitialPlan --> PersistPlan
    PersistPlan --> SelectNext
    SelectNext --> ExecuteOneTool: CALL_TOOL
    ExecuteOneTool --> SelectNext: OBSERVE
    SelectNext --> Replan: REPLAN
    Replan --> PersistPlan
    SelectNext --> ValidateEvidence: FINISH或达到调用上限
    ValidateEvidence --> Replan: 证据不足且仍可重规划
    ValidateEvidence --> GenerateScenarios: 调查充分
    GenerateScenarios --> RankScenarios
    RankScenarios --> PolicyGate
    PolicyGate --> ExecuteAction: L0/L1
    PolicyGate --> WaitApproval: L2/L3
    WaitApproval --> ExecuteAction: 批准
    WaitApproval --> Replan: 拒绝或退回
    ExecuteAction --> VerifyOutcome
    VerifyOutcome --> Replan: 未达到成功标准且仍可处理
    VerifyOutcome --> GenerateReport: 完成、部分完成或阻塞
    GenerateReport --> [*]
```

当前开发切片已经实现 `Understand → InitialPlan → SelectNext → ExecuteOneTool → Observe → SelectNext → ValidateEvidence → GenerateScenarios → PolicyGate`。`SelectNext` 每轮只能输出 `CALL_TOOL`、`REPLAN` 或 `FINISH` 之一；证据通过后生成2至5个候选方案并执行确定性风险审查。当前在审查结果处停止，不进入真实 `WaitApproval`、`ExecuteAction` 和 `VerifyOutcome`。

## 3. Agent 状态

| 字段 | 含义 | 持久化位置 |
| --- | --- | --- |
| `mission` | 原始任务和身份 | `missions` |
| `goal_spec` | 目标、约束、成功标准、实体、歧义 | `agent_runs.output_payload` |
| `plan` | 当前结构化计划 | `mission_plans` |
| `plan_steps` | 步骤、依赖、工具和预期产出 | `mission_plan_steps` |
| `observations` | 工具调用结果摘要 | `tool_invocations` |
| `next_action` | 单步工具选择、重规划或结束决定 | 当前运行状态 |
| `tool_call_count` | 跨重规划连续累计的工具调用数 | `tool_invocations`可复核 |
| `tool_call_signatures` | 已执行工具与参数签名，用于防重复 | 当前运行状态 |
| `evidence_refs` | 可验证证据编号 | `tool_evidence` |
| `validation` | 覆盖率、冲突和缺失项 | `agent_runs.output_payload` |
| `answer` | 确定性事实、证据引用、模型建议和数据缺口 | `agent_runs.output_payload` |
| `conversation` | 会话、轮次、最近消息和任务关联 | `conversation_sessions`、`conversation_messages` |
| `candidate_scenarios` | 候选方案、动作和证据引用 | `mission_artifacts` |
| `policy_decisions` | 风险等级和审批要求 | `policy_decisions` |
| `verification` | 成功标准实际结果 | `verification_results` |
| `errors` | 可恢复与不可恢复错误 | `agent_runs.error_message` |
| `budgets` | 步骤、重规划、Token、成本上限 | 运行配置与 `agent_runs` |

不保存模型私有思维链，只保存结构化决定、简短理由、引用证据和计划变化。

## 4. 节点契约

### Understand

输入：任务原文、已知异常、用户身份和企业政策。

输出：`GoalSpec`，包含目标、约束、成功标准、相关实体和待确认歧义。Pydantic 校验失败时最多重试一次，仍失败则任务进入 `BLOCKED`。

### Plan / Replan

输入：`GoalSpec`、已有证据、失败或冲突反馈。

输出：有向无环计划。每一步必须声明步骤类型、依赖、预期产出；查询步骤只能选择工具注册表中的工具。重规划创建新版本，不覆盖旧计划。

计划持久化前执行可执行性检查：依赖必须指向更早步骤，跨步骤变量只能引用更早的工具输出，不能引用没有运行时输出的 `CALCULATE`、`DECIDE`、`VERIFY` 或 `REPORT` 步骤。非法计划最多反馈给模型重写一次。

初始计划是调查方向，不再作为固定脚本顺序执行。重规划会创建新的计划版本，但保留此前所有工具观察、调用签名和已消耗预算。

### SelectNext / Observe

模型每次只能选择一个动作：

- `CALL_TOOL`：从注册表选择一个工具，并提交已经从任务或观察中解析出的具体参数；
- `REPLAN`：现有调查路线不可行时创建新计划版本；
- `FINISH`：现有证据足以回答时进入确定性验证。

执行器拒绝未注册工具、带步骤模板的动态参数以及已经执行过的相同“工具+参数”组合。无效选择会把原因反馈给模型重选一次。每次真实调用都会生成 `runtime_*` 计划步骤并持久化，因此可以对比“初始计划”和“实际行动轨迹”。

### ExecuteTool

执行器校验工具名和参数后调用白名单工具。工具统一返回业务数据、`evidence_id`、来源、观测时间、置信度和哈希。失败会写入调用记录，不允许模型伪造替代结果。

### ValidateEvidence

确定性验证器检查：

- 关键结论是否引用存在的证据；
- 证据是否来自允许的数据源且在有效时间范围内；
- 证据是否相互冲突；
- 计划需要的信息是否齐全；
- 证据覆盖率是否达到门槛。

未通过时返回结构化缺失项，路由到继续调查或重规划。

### SynthesizeGroundedAnswer

模型根据已经验证的观察结果提出建议、数据缺口和追问，每项发现必须引用本次运行真实存在的证据编号。执行器拒绝未知证据编号，并从工具记录确定性生成事实描述、记录数量和领域汇总，避免模型计算错误进入最终事实输出。

### GenerateScenarios / RankScenarios

当前由模型组合2至5个候选方案，服务端校验每个动作引用的证据编号，并将方案包写入 `mission_artifacts`。确定性硬约束过滤和 Pareto 比较属于下一阶段，尚未实现。

### PolicyGate / WaitApproval

确定性策略引擎已经根据动作类型、金额影响、不可逆性、权限敏感度和证据置信度给出 L0-L3 决定，并写入 `policy_decisions`。当前只输出 `DRAFT_ONLY`、`REQUIRE_APPROVAL` 或 `REQUIRE_DUAL_APPROVAL` 审查结果；LangGraph审批暂停与恢复尚未接入。

### Incremental Monitor Gate

定时巡查默认每60分钟唤醒并回看最近1天。调度器先运行确定性SQL异常扫描，对异常记录排序后计算SHA-256指纹：无异常返回 `SKIPPED_NO_ANOMALIES`；指纹与上次成功结果相同则返回 `SKIPPED_UNCHANGED`；只有异常集合首次出现或发生变化时才启动Agent。每次结果写入 `monitoring_runs`，因此可以验收是否真的跳过了模型调用。

### ExecuteAction / VerifyOutcome

执行器只接受已经批准并带幂等键的白名单动作。执行后重新调用查询工具，将实际指标与 `success_criteria` 逐项比较。

### GenerateReport

报告只能引用任务、计划、证据、方案、审批、执行和验收对象。报告生成失败不影响既有业务事实和审计记录。

## 5. 模型接口

业务代码依赖 `AgentModelProvider`，不依赖特定厂商。生产实现使用 OpenAI 兼容接口，配置项包括服务地址、模型名和密钥；结构化输出必须经过 Pydantic 校验。

开发测试Provider只能返回固定、明确标记的测试结果，用于验证状态机、持久化和工具链。它不能作为比赛大模型能力证据，界面和API必须返回 `FIXTURE` 标记。

## 6. 运行限制

- 单次调查最多 10 次工具调用（宽泛问题收紧到 6 次），重规划不会重置计数；
- 同一轮里相互独立的只读查询并行执行，最多 4 个并发；
- 相同工具和相同参数在一次调查中不得重复调用；
- 无效的动态选择最多反馈给模型重选 1 次；
- 证据不足最多自动重规划 1 次；
- 达到Token、费用或时间预算后进入 `BLOCKED`；
- 相同任务、步骤和动作使用幂等键防重；
- L2/L3动作未批准时图必须暂停；
- 任一硬约束冲突都优先于模型建议。

## 7. 完成条件

| 状态 | 条件 |
| --- | --- |
| `EVIDENCE_READY` | 当前调查所需证据完整，可以生成方案 |
| `WAITING_APPROVAL` | 方案可行但需要人工审批 |
| `COMPLETED` | 全部成功标准通过 |
| `PARTIAL` | 部分标准通过且没有可继续执行的动作 |
| `BLOCKED` | 缺少数据、权限、审批或预算 |
| `FAILED` | 不可恢复的系统错误或执行失败 |

任务不能仅因模型输出了报告而进入 `COMPLETED`。

## 8. 当前切片验收

- Agent从任务中提取订单实体、经营目标和约束；
- 生成并持久化至少一个版本化计划；
- 每轮只通过工具注册表选择一个工具，并在观察结果后决定下一步；
- 查询 `SO-20260916-001` 并取得140箱缺口；
- 每条结果具有独立哈希证据；
- 验证器计算证据覆盖率并返回 `EVIDENCE_READY`；
- 无法识别订单或证据为空时返回 `BLOCKED`，不编造结论；
- 固定Provider测试与真实模型运行在API中可明确区分。
- 主动体检可从数据库发现多领域异常，不要求用户预先指定订单号；
- 销售与物流工具能够返回期间趋势和订单发运状态；
- 无数据支持的供应链或物流异常只能作为数据缺口，不能编造为事实；
- 模型引用不存在的证据编号时，Agent拒绝交付；
- 最终事实文本由执行器根据数据库记录生成，模型只负责建议和追问。
- 动态调用不超过6次，相同工具与参数不会重复执行；
- 实际调用步骤以 `runtime_*` 持久化，可审计初始计划与真实执行差异。
