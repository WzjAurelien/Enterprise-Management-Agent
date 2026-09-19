# Maixu Agent Backend

Python 3.12 backend for the evidence-grounded operations Agent.
麦序食品经营闭环 Agent 的服务端：FastAPI + LangGraph + SQLAlchemy + MySQL。

## 本地启动

虚拟环境固定在 `v1/.venv`，数据库凭据从 `v1/.env` 读取（该文件已被 git 忽略，绝不提交）。

```bash
cd v1
python3.12 -m venv .venv
./.venv/bin/pip install -e './backend[dev]'
./.venv/bin/pytest backend -q

docker compose up -d mysql

./.venv/bin/uvicorn maixu_agent.api.main:app \
  --app-dir backend/src --host 127.0.0.1 --port 8000 --reload
```

需要真实大模型时，每位开发者在自己的 `.env` 里配置自己的密钥：

```bash
./scripts/configure-deepseek.sh   # 交互式输入，写入 .env 并设为 600 权限
```

**改完 `.env` 必须重启后端**：`get_settings()` 带 `lru_cache`，配置在进程启动时读取一次。

## 能力概览

### E-PAV 调查闭环

`run-investigation` 执行一条受控的 LangGraph 状态机：

```
understand → plan → persist_plan → select_next → execute_selected
           → validate_evidence → synthesize → evidence_ready / blocked
                    ↑                                    │
                    └──────────── replan ────────────────┘
```

- **计划版本化**：新证据导致原计划不可行时保留旧版、新建版本并记录变更原因；
- **证据缺口停止**：工具次数是安全上限，不是思考目标；证据已齐、连续无新证据、时间耗尽或工具预算耗尽时分别记录明确停止原因；
- **并行取证**：同一轮里相互独立的只读查询并行执行（`max_parallel_tool_calls=4`），
  实测把 6 次工具观测的模型往返从 6 次降到 2 次；
- **证据校验**：支持结论与总结论，覆盖率不足则重规划或阻塞；
- **拒绝重复**：拒绝重复的工具+输入组合，拒绝引用不存在的证据编号；
- **确定性事实**：发现里的领域、严重度与事实陈述由执行器按工具返回结果生成，
  模型只负责选工具、提建议、给待确认问题。

### 受控只读工具（13 个）

`find_customer_orders`、`get_order_fulfillment_risk`、`get_inventory_availability`、`get_expiring_inventory`、
`calculate_production_requirements`、`get_production_capacity_risk`、`get_purchase_arrival_risk`、
`get_customer_credit_exposure`、`get_quality_batch_risk`、`get_quality_batch_impact`、
`scan_operating_anomalies`、`get_sales_trend`、`get_logistics_delay_risk`。

每个工具使用结构化输入输出并返回证据编号；调用结果写入审计链，
每条证据带来源系统、观测时间、置信度与 SHA-256 哈希。白名单之外不可调用，
也不能执行任意 SQL 或直接修改业务表。

### 风险门控（确定性，模型不能绕过）

`R = 0.35×金额影响 + 0.30×不可逆性 + 0.25×权限敏感度 + 0.10×(1−数据置信度)`

映射为 `L0`（自动）/ `L1`（仅草稿）/ `L2`（单人审批）/ `L3`（多人审批），
并决定 `DRAFT_ONLY` / `REQUIRE_APPROVAL` / `REQUIRE_DUAL_APPROVAL`。
命中规则与理由写入 `policy_decisions`。

### 任务终态

终态**由风险门控决定**，不是"只要调查成功"：

| 推荐方案的风险判定 | 终态 |
| --- | --- |
| `REQUIRE_APPROVAL` / `REQUIRE_DUAL_APPROVAL` | `ACTION_PENDING` |
| `DRAFT_ONLY`（只读复核） | `COMPLETED` |
| 方案生成降级（无可审批对象） | `COMPLETED` |
| 未取得足够证据 | `PARTIAL` |

只看推荐方案：备选里存在需审批的路径不应把任务挂进审批队列。
实现见 `AgentService._terminal_status`，测试见 `tests/test_terminal_status.py`。

真实企业连接仍然**不执行任何业务写操作**。普通任务以“方案已生成、等待审批”结束。
本地 `maixu_food` 演示沙盒额外支持两种白名单质量动作，用来验收审批、幂等执行和数据库复验；
它不是通用写权限，也不会在数据库名或沙盒开关不匹配时开放。

### 增量巡查

每 60 分钟唤醒一次，先做确定性 SQL 扫描，再比较异常指纹：

- 未发现异常 → `SKIPPED_NO_ANOMALIES`
- 指纹与上次相同 → `SKIPPED_UNCHANGED`

两条路径都**不调用模型**，只记录一次可审计的巡查运行——这正是控制成本的关键机制。
默认关闭，可通过接口开启与配置。

### 运行层（任务队列与检查点）

- `agent_jobs`：带租约（lease）、心跳、重试（`max_attempts=3`）与取消的作业队列；
- `agent_checkpoints`：按节点保存状态，支持断点续跑；
- 执行模式由 `AGENT_EXECUTION_MODE` 决定：
  - `background`（默认）：FastAPI 进程内执行排队任务，本机开发最简单；
  - `worker`：`python -m maixu_agent.worker` 独立进程轮询 MySQL 队列。

### 双层记忆

| 类型 | 位置 | 写入者 |
| --- | --- | --- |
| 长期记忆（政策 / 定义 / 偏好） | `config/agent_memory.toml` | 人工审核后手写，服务只读 |
| 案例记忆（每次问答自动积累） | `agent-data/case_memory.sqlite3` | 自动写入 + 相似度检索 |

案例检索用 n-gram Jaccard 相似度叠加领域/实体匹配，
阈值与条数由 `AGENT_CASE_MEMORY_MIN_SIMILARITY`、`AGENT_CASE_MEMORY_LIMIT` 控制。
案例记忆写入 **Agent 自有的 SQLite**，绝不写企业业务库。

### 质量评测

每次运行把指标写入 `agent_eval_results`：任务成功率、证据覆盖率、无证据结论数、
工具重复率、计划对齐率、是否降级、模型调用次数、耗时、Token 与终止原因。
由 `GET /api/v1/metrics/agent-quality` 汇总。

固定回归集位于 `backend/evals/competition_cases.json`，包含40条查询、诊断、决策、巡查、歧义和数据缺口案例：

```bash
./.venv/bin/python backend/scripts/run_competition_evals.py --dry-run
./.venv/bin/python backend/scripts/run_competition_evals.py --limit 5
```

### 演示沙盒

`GET /api/v1/demo/state`、`POST /api/v1/demo/advance`（1/7/30 天）、
`POST /api/v1/demo/reset`。推进日期会**确定性生成**订单、库存批次、采购单、
发票与投诉（固定种子，可复现），并自动运行一次经营巡查。
只允许在数据库名恰为 `maixu_food` 时写入，禁止指向真实企业库。

任务详情的演示动作接口支持 `QUALITY_REINSPECTION_DRAFT`（L2单签）和
`INVENTORY_HOLD_DRAFT`（L3跨质量部与管理部双签）。创建时重新验证候选方案、证据归属和目标批次，
执行时必须提供 `Idempotency-Key`，最后重新读取数据库形成逐项复验结果。

## 接口清单

前端调用契约、轮询流程、分页与统一错误格式见 [`v1/README.md` 第 11 节](../README.md#11-前端api说明)。

| 分组 | 接口 |
| --- | --- |
| 系统 | `GET /health`、`GET /api/v1/meta/capabilities`、`GET /api/v1/meta/adapter-health`、`GET /api/v1/dashboard/summary` |
| 任务 | `POST /api/v1/missions`、`GET /api/v1/missions`、`GET /api/v1/missions/{no}` |
| 任务结果 | `GET /missions/{no}/result`、`/timeline`、`/evidence`、`/runtime` |
| 任务控制 | `POST /missions/{no}/cancel`、`POST /missions/{no}/run-investigation[-async]` |
| 工具调试 | `POST /missions/{no}/tools/*`（13 个，供接口验收，界面不调用） |
| 经营问答 | `POST /api/v1/assistant/ask`、`/ask-async`、`/operating-scan` |
| 会话 | `GET /api/v1/assistant/sessions`、`/sessions/{session_id}` |
| 巡查 | `GET|PUT /api/v1/monitoring/operating-scan`、`POST .../run-now`、`GET .../runs` |
| 用量与评测 | `GET /api/v1/metrics/model-usage`、`GET /api/v1/metrics/agent-quality` |
| 记忆 | `GET /api/v1/memory`、`/memory/cases`、`/memory/cases/search` |
| 沙盒 | `GET /api/v1/demo/state`、`POST /api/v1/demo/advance`、`/demo/reset` |
| 演示动作 | `POST|GET /api/v1/demo/missions/{no}/actions`、`POST /api/v1/demo/actions/{id}/approve|execute|verify` |

浏览器客户端应使用 `ask-async`，轮询返回的任务地址，再读取 `result`、`timeline`、`evidence`。
同步接口保留给命令行与脚本。

## 与模型交互的两个硬约束

这两条都是实测踩出来的，改动前请先读：

**1. DeepSeek 的 `reasoning_tokens` 也计入 `max_tokens`。**
输出上限设小时，推理一长就会吃满预算、正文被截断甚至返回空 `content`，
表现为 `JSONDecodeError`。实测（同一跨领域场景，输出 3 个候选方案）：

| `max_tokens` | 结果 |
| --- | --- |
| 5000 | reasoning 2615，正文被截断，空响应 |
| 10000 | 仍被截断（content 长度 9752） |
| 16000 | reasoning 2773，content 16401，正常 |

因此默认 `LLM_MAX_OUTPUT_TOKENS=16000`；provider 在仍被截断时会继续抬升到 32768，
并识别 `finish_reason="length"` 与空 `content` 自动重试。

**2. `LLM_MAX_OUTPUT_TOKENS` 与 `AGENT_INVESTIGATION_TIMEOUT_SECONDS` 是耦合的。**
输出上限越高、单次响应越慢，共享的模型调用总时长必须同步放宽。
实测 150 秒在输出上限 16000 时会中途撞墙（6 次调用累计 151.7 秒报
`Agent model-call deadline exceeded`），因此默认 300 秒。

另外 `.env` 里 `LLM_INPUT_COST_PER_MILLION` / `LLM_OUTPUT_COST_PER_MILLION`
**留空会让 Settings 抛 `decimal_parsing` 错误**，必须整行注释掉或填数字。

## 测试

```bash
cd v1
./.venv/bin/pytest backend -q                    # 全量
./.venv/bin/python backend/scripts/smoke_backend.py
./.venv/bin/python backend/scripts/smoke_tools.py
./.venv/bin/python backend/scripts/check_adapter.py
./.venv/bin/python backend/scripts/run_competition_evals.py --dry-run
```

覆盖重点：模型输出容错、并行工具执行、DeepSeek 截断恢复、
任务终态判定、会话与任务关联、案例记忆读写。

## 安全边界

- Agent 只有只读语义工具，没有任意 SQL 执行入口；
- 证据带 SHA-256 哈希，写入后不可篡改；
- 案例记忆写 Agent 自有 SQLite，不落企业库；
- 演示沙盒及其白名单动作只在数据库名为 `maixu_food` 且显式启用时生效；
- 密钥只存在于本机 `.env`（git 忽略、权限 600），不写日志、不回传前端。
