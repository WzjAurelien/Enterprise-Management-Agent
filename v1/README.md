# v1：麦序食品经营闭环 Agent 基础

目标数据库版本为 MySQL 8.4 LTS。

Windows首次部署请阅读 [`docs/deployment-windows.md`](docs/deployment-windows.md)；macOS/Linux阅读 [`docs/deployment.md`](docs/deployment.md)。手册覆盖Docker、前后端启动、案例种子、DeepSeek配置、已有数据库迁移、验收步骤和故障排查。

## 1. 目标

建立一个可运行、可审计的 MySQL 数据底座，并在其上实现可验收的经营任务闭环。完整目标包括：

1. 读取企业现有业务数据，或接收管理者的自然语言任务；
2. 识别缺货、临期、逾期、毛利和质量风险；
3. 从模糊任务中提取目标、约束和成功标准；
4. 自主拆解计划，跨销售、供应链、财务和质量领域调用工具调查；
5. 根据新证据调整计划，比较方案并生成可追溯建议；
6. 创建任务、发起审批并通过受控业务接口执行；
7. 重新查询经营指标，验收执行结果；
8. 交付方案、证据、审批、执行和复盘报告。

当前已经完成数据库、标准视图、模拟数据、LangGraph动态调查循环和13个受控经营工具。FastAPI既能接收具体经营任务，也能发起主动经营体检；DeepSeek先生成初始调查方向，随后根据证据缺口选择“继续调用工具、重规划或结束”。确定性执行器负责白名单、动态预算、防重复、证据校验、停止原因、取消与事实输出。调查完成后，仅当问题确实需要处理方案时，大模型才生成候选方案，确定性风险评分器给出L0至L3风险等级和审查要求。计划、节点检查点、运行时步骤、工具调用、哈希证据、方案、风险判断和评测指标均进入可审计链。

当前能力覆盖订单、库存、采购、物料、生产产能、物流、销售、客户信用、应收和质量批次追溯。定时巡查默认关闭；启用后每60分钟先执行确定性SQL扫描，异常集合未变化时跳过大模型。真实企业连接始终只读；本地演示沙盒额外支持质量复检草稿与库存冻结两种白名单动作，并完整展示风险复算、单人或双人审批、幂等执行和数据库复验。真实企业审批系统对接、更多正式业务动作和多目标Pareto优化仍属于产品后续阶段。

能力边界按以下三层验收：

- **已实现**：任务理解、动态规划、13个只读工具、证据约束、风险门控、异步运行、增量巡查、独立案例记忆、适配契约检查和固定评测集；
- **演示可验证**：在 `maixu_food` 沙盒中推进业务日期，并对两种白名单质量动作完成审批、执行和复验；
- **产品目标**：对接真实企业审批/ERP写接口、扩展动作目录和组织权限，不允许 Agent 绕过企业原有控制直接写业务表。

详细实施方案见 [`docs/solution.md`](docs/solution.md)。

## 2. 模拟企业

麦序食品是一家区域型烘焙食品生产与经销企业：

- 苏州中央工厂与中央仓；
- 杭州区域仓；
- 约 48 个商品及原料 SKU；
- 客户包括连锁咖啡、便利店、经销商、酒店和独立烘焙门店；
- 标准品采用备货生产，大客户定制品采用按单生产；
- 商品按批次、保质期和质量状态管理；
- B2B 客户具有信用额度和结算账期。

初版种子数据只覆盖验证核心关系所需的代表性子集，不追求 18 个月完整数据量。后续应使用数据生成器扩展历史数据。

## 3. 数据范围

| 领域 | 核心数据 |
| --- | --- |
| 主数据 | 部门、员工、仓库、客户、供应商、物料与商品 |
| 销售 | 销售订单、明细、客户价格、发货 |
| 采购 | 采购订单、明细、供应商供货关系 |
| 生产 | BOM、生产工单、生产批次 |
| 库存 | 库存批次、可用量、预留量、库存流水 |
| 质量 | 来料/成品检验、客户投诉、批次追溯 |
| 财务 | 发票、收款、核销、应收余额 |
| Agent | 异常、证据、建议、任务、审批、执行日志 |

## 4. 接入边界

`agent_*` 视图是经营 Agent 的稳定数据接口。后续接入真实企业时，由实施人员针对企业原始表编写相同字段契约的视图或查询，Agent 核心逻辑不直接依赖企业内部表名。

Agent 使用 `maixu_agent_readonly` 账号，只能查询 `maixu_food`。正式业务动作通过任务和审批表发起，不允许 Agent 直接修改企业原始订单、库存或财务记录。

## 5. 演示场景

种子数据预置以下场景：

- 连锁客户大额增单导致可用库存不足；
- 杭州仓存在 30 天内到期的合格库存；
- 同一客户存在逾期应收和信用敞口；
- 关键原料黄油不足，补货尚未到达；
- 某批次产品出现多条客户投诉。

主场景不会把具体查询步骤直接告诉 Agent。管理者只提出“尽量按期交付、减少临期报损且不突破信用政策”的模糊经营目标，Agent 需要自主规划调查步骤、调用工具发现上述事实、提交必要审批、执行批准动作并验证处理前后指标。

## 6. 启动方式

### 本机 MySQL 8.4

安装 `mysql@8.4` 后，首次初始化：

```bash
cd v1
cp .env.example .env
# 将 .env 中的三个示例密码替换为仅用于本机开发的密码
./scripts/bootstrap-local.sh
```

后续管理：

```bash
./scripts/mysql-local.sh status
./scripts/mysql-local.sh stop
./scripts/mysql-local.sh start
./scripts/smoke-local.sh
```

数据库物理数据保存在 `v1/mysql-data/`，不会提交到 Git。

### Docker Compose

也可以使用 Docker Desktop、OrbStack 或其他兼容 Docker Compose 的运行环境：

```bash
cd v1
cp .env.example .env
# 将 .env 中的三个示例密码替换为仅用于本机开发的密码
docker compose up -d
```

首次启动会按顺序执行 `database/init/` 下的脚本。MySQL 就绪后执行：

```bash
docker compose exec mysql \
  sh -lc 'mysql -umaixu_app -p"$MYSQL_PASSWORD" maixu_food' \
  < database/checks/smoke_test.sql
```

如果修改了初始化 SQL，需要删除演示数据卷后重新初始化。该操作会清空此项目容器中的数据库，应仅用于本地模拟环境：

```bash
docker compose down -v
docker compose up -d
```

## 7. VS Code 连接

使用 Database Client 或 SQLTools MySQL 驱动，填写：

```text
Host: 127.0.0.1
Port: 3306
Database: maixu_food
Username: maixu_app
Password: .env 中的 MYSQL_APP_PASSWORD
```

Agent 连接时改用 `maixu_agent_readonly` 和 `MYSQL_AGENT_PASSWORD`。

## 8. 后端开发

后端统一使用 Python 3.12，虚拟环境位于 `v1/.venv`，不会修改系统或 Anaconda 环境。

首次拉取时，从仓库中的虚构案例种子初始化本机运行记忆；已有运行库时该命令不会覆盖：

```bash
test -f agent-data/case_memory.sqlite3 || \
  cp agent-data/case_memory.seed.sqlite3 agent-data/case_memory.sqlite3
```

```bash
cd v1
./scripts/mysql-local.sh start
./scripts/apply-workflow-schema-local.sh
./.venv/bin/pytest backend
./.venv/bin/python backend/scripts/smoke_backend.py
./.venv/bin/uvicorn maixu_agent.api.main:app --app-dir backend/src --reload
```

启动后可访问 `http://127.0.0.1:8000/docs` 查看和调用当前 API。

巡查接口默认配置为关闭、每60分钟、回看1天。可通过
`PUT /api/v1/monitoring/operating-scan` 启用，通过
`POST /api/v1/monitoring/operating-scan/run-now` 手动验收；运行历史位于
`GET /api/v1/monitoring/operating-scan/runs`。

连续命令行问答入口：

```bash
cd v1
./.venv/bin/python assistant_chat.py
```

也可以直接把问题作为参数传入：

```bash
./.venv/bin/python assistant_chat.py "最近公司有哪些需要优先处理的经营问题？"
```

交互模式会复用同一个 `session_id`。输入 `/new` 开始新会话，输入 `/exit` 退出。历史对话只用于理解指代，每一轮经营事实都会重新查询数据库。

## 9. 合作者从零运行

推荐使用“Docker运行MySQL、本机Python运行FastAPI”的方式。不要复制或提交 `mysql-data/`，数据库会由 `database/init/` 中的脚本自动重建。

### 9.1 准备环境

- 安装Git；
- 安装Docker Desktop、OrbStack或其他兼容Docker Compose的运行环境；
- 安装Python 3.12；
- 确认本机3306和8000端口没有被其他服务占用。

### 9.2 克隆并配置

```bash
git clone https://github.com/WzjAurelien/Enterprise-Management-Agent.git
cd Enterprise-Management-Agent/v1
cp .env.example .env
```

编辑 `.env`，只需要先修改以下三个本地开发密码：

```dotenv
MYSQL_ROOT_PASSWORD=自行设置的本机root密码
MYSQL_APP_PASSWORD=自行设置的本机应用密码
MYSQL_AGENT_PASSWORD=自行设置的本机只读密码
```

默认 `AGENT_PROVIDER=fixture`，不会访问外部模型，也不需要API Key。不要向Git提交 `.env`。

### 9.3 启动并初始化MySQL

```bash
docker compose up -d mysql
docker compose ps
```

首次创建数据卷时，MySQL会依次执行：

```text
001_schema.sql              业务表
002_seed_data.sql           麦序食品模拟数据
003_views.sql               Agent标准只读视图
004_create_agent_user.sh    Agent只读账号
005-009                     任务、会话、证据、模型用量和增量巡查结构
010_agent_runtime.sql       任务队列、检查点和恢复
011_agent_memory_and_evals.sql  评测结构
012_demo_sandbox.sql        演示日期推进沙盒
013_competition_upgrade.sql 产能数据与竞赛增强
014_demo_action_loop.sql    演示审批、执行与复验
```

等待容器状态变为 `healthy`。初始化脚本只在空数据卷首次启动时执行。

### 9.4 安装并启动后端

```bash
python3.12 -m venv .venv
./.venv/bin/pip install -e './backend[dev]'
./.venv/bin/pytest backend -q

./.venv/bin/uvicorn maixu_agent.api.main:app \
  --app-dir backend/src --host 127.0.0.1 --port 8000 --reload
```

不要使用全局Python或Anaconda安装项目依赖。所有依赖都保存在 `v1/.venv/`。

### 9.5 验证服务

在另一个终端执行：

```bash
curl http://127.0.0.1:8000/health
curl http://127.0.0.1:8000/api/v1/monitoring/operating-scan
```

健康检查应返回：

```json
{"status":"ok","database":"connected"}
```

API入口：

- Swagger：<http://127.0.0.1:8000/docs>
- OpenAPI JSON：<http://127.0.0.1:8000/openapi.json>
- 经营问答：`POST /api/v1/assistant/ask`
- 巡查配置：`GET /api/v1/monitoring/operating-scan`
- 手动巡查：`POST /api/v1/monitoring/operating-scan/run-now`
- 巡查历史：`GET /api/v1/monitoring/operating-scan/runs`
- 模型用量：`GET /api/v1/metrics/model-usage`
- Agent质量：`GET /api/v1/metrics/agent-quality`
- 企业适配检查：`GET /api/v1/meta/adapter-health`
- 演示沙盒：`GET /api/v1/demo/state`
- 演示动作闭环：`GET /api/v1/demo/missions/{mission_no}/actions`

### 9.6 前端联调

前端开发服务器建议把 `/api` 和 `/health` 代理到 `http://127.0.0.1:8000`，这样不需要在开发阶段开放跨域。以Vite为例：

```ts
// vite.config.ts
server: {
  proxy: {
    "/api": "http://127.0.0.1:8000",
    "/health": "http://127.0.0.1:8000"
  }
}
```

前端应使用 `/openapi.json` 生成或维护TypeScript接口类型，不要根据界面自行猜测字段。Agent调用可能持续数十秒到数分钟，界面需要加载、超时、失败和重试状态。

### 9.7 可选：启用DeepSeek

每位开发者使用自己的密钥：

```bash
./scripts/configure-deepseek.sh
```

脚本只把密钥写入本机被忽略的 `.env`。配置后重启Uvicorn。模拟企业数据会发送给配置的DeepSeek API；不要接入真实企业数据或在未授权情况下运行。

### 9.8 停止与重新初始化

停止服务：

```bash
docker compose stop mysql
```

只有需要彻底重建模拟数据库时才执行下面的命令。它会删除此项目的Docker数据卷和其中全部本地任务记录：

```bash
docker compose down -v
docker compose up -d mysql
```

### 9.9 常见问题

- `3306 address already in use`：停止本机其他MySQL，或修改Compose端口和 `.env` 中的连接端口。
- `8000 address already in use`：停止旧Uvicorn，或换一个端口并同步修改前端代理。
- `/health` 返回数据库错误：先检查 `docker compose ps` 是否为 `healthy`，再核对 `.env` 密码。
- 修改了初始化SQL但数据库没变化：初始化脚本只在空卷执行；确认无需保留本地记录后再使用 `docker compose down -v`。
- 前端请求被浏览器拦截：使用开发服务器代理，不要直接跨域请求8000端口。

## 10. Git协作约定

- `main` 保持可运行，功能开发使用独立分支并通过Pull Request合并；
- 前端代码放在 `v1/frontend/`；
- 不提交 `.env`、`.venv/`、`mysql-data/`、日志、PID、socket或编辑器配置；
- 企业MySQL结构和模拟数据变更必须新增迁移或更新初始化SQL，不能上传其物理数据库文件；
- `agent-data/case_memory.seed.sqlite3` 是仅含虚构案例的演示种子库，可以共享；运行库及真实企业案例不得提交；
- 提交前至少运行 `./.venv/bin/pytest backend -q`；
- 修改API响应模型后同步检查 `/openapi.json` 和前端类型。

## 11. 前端API说明

所有业务接口以 `/api/v1` 开头。Swagger和OpenAPI分别位于 `/docs`、`/openapi.json`。前端应优先使用异步接口提交长任务，并通过任务状态、结果和时间线接口轮询；同步接口主要用于命令行调试和兼容现有调用方。

### 11.1 系统与首页

| 方法与路径 | 作用 | 是否调用模型 |
| --- | --- | --- |
| `GET /health` | 检查FastAPI和MySQL是否可用；部署健康检查使用 | 否 |
| `GET /api/v1/meta/capabilities` | 返回API版本、当前Provider模式、模型名和13个受控工具说明 | 否 |
| `GET /api/v1/meta/adapter-health` | 检查企业适配层的6项稳定数据契约，返回缺失字段和是否可运行 | 否 |
| `GET /api/v1/dashboard/summary` | 返回任务状态数量、活动会话、开放异常、最近任务、巡查配置和模型用量，供首页一次加载 | 否 |
| `GET /api/v1/metrics/model-usage?limit=20` | 返回累计模型调用、Token、耗时、可选成本和最近运行 | 否 |
| `GET /api/v1/metrics/agent-quality?limit=100` | 汇总任务成功率、证据覆盖率、计划一致率、降级率、耗时和Token | 否 |
| `GET /api/v1/memory?scope_key=company&limit=20` | 只读返回 `config/agent_memory.toml` 中当前生效的人工审查规则和经验 | 否 |
| `GET /api/v1/memory/cases?limit=20` | 查看 Agent 自动沉淀的历史调查案例；案例保存在独立本地文件，不进入企业 MySQL | 否 |
| `GET /api/v1/memory/cases/search?query=...&limit=3` | 按业务实体、经营领域和文本相似度检索历史案例 | 否 |

`meta/capabilities.agent_mode` 为 `FIXTURE` 时表示本地固定测试Provider，不代表真实大模型能力；为 `LLM` 时才是外部模型运行。

### 11.2 任务中心

| 方法与路径 | 作用 | 主要参数或返回内容 |
| --- | --- | --- |
| `POST /api/v1/missions` | 创建一个结构化经营任务，不自动调查 | 请求包含任务原文、目标、约束、成功标准和优先级 |
| `GET /api/v1/missions` | 分页查询任务列表 | 可选 `mission_status`、`source_type`、`limit`、`cursor` |
| `GET /api/v1/missions/{mission_no}` | 轮询单个任务的当前状态 | 返回 `PLANNING`、`INVESTIGATING`、`ACTION_PENDING`、`FAILED` 等状态 |
| `GET /api/v1/missions/{mission_no}/result` | 读取最新Agent运行和完整交付结果 | 返回回答、观察、证据校验、方案、风险、Token、耗时和错误 |
| `GET /api/v1/missions/{mission_no}/timeline` | 读取任务可视化时间线 | 返回计划版本、步骤、工具调用、风险审查和交付物事件 |
| `GET /api/v1/missions/{mission_no}/evidence?limit=100` | 读取任务的数据库证据明细 | 返回来源、业务引用、观测时间、置信度、载荷和哈希 |
| `POST /api/v1/missions/{mission_no}/run-investigation` | 同步运行调查并等待完整结果 | 会调用当前Provider；适合调试，不推荐浏览器长任务 |
| `POST /api/v1/missions/{mission_no}/run-investigation-async` | 后台运行调查并立即返回轮询地址 | 返回HTTP 202；相同任务已有运行时返回409 |
| `GET /api/v1/missions/{mission_no}/runtime` | 查看队列状态、租约、心跳、取消和最近检查点 | 独立Worker与故障恢复状态 |
| `POST /api/v1/missions/{mission_no}/cancel` | 请求取消尚未结束的异步调查 | 节点边界和工具批次之间生效 |

任务列表使用基于 `mission_id` 的游标分页。请求下一页时，把上一页的 `next_cursor` 原样作为 `cursor` 传回；不要自行计算页码。

### 11.3 经营问答与会话

| 方法与路径 | 作用 | 是否等待模型 |
| --- | --- | --- |
| `POST /api/v1/assistant/ask` | 同步经营问答，返回完整回答、方案和风险 | 是 |
| `POST /api/v1/assistant/ask-async` | 推荐给前端的异步经营问答，立即返回任务号和轮询地址 | 否，后台继续运行 |
| `GET /api/v1/assistant/sessions` | 分页读取会话列表 | 否 |
| `GET /api/v1/assistant/sessions/{session_id}` | 读取一个会话最近20条消息及关联任务、证据编号 | 否 |
| `POST /api/v1/assistant/operating-scan` | 用户主动要求一次跨领域经营体检，并同步等待完整结果 | 是 |

首次问答不传 `session_id`；后续问题复用返回的 `session_id`。历史消息只用于理解“这个订单”“刚才的客户”等指代，当前经营事实仍会重新查询数据库。

推荐的异步请求：

```http
POST /api/v1/assistant/ask-async
Content-Type: application/json
Idempotency-Key: 前端生成的稳定请求标识

{
  "question": "最近公司有哪些需要优先处理的经营问题？",
  "session_id": null
}
```

接口返回HTTP 202：

```json
{
  "session_id": "CONV-...",
  "turn_no": 1,
  "mission_no": "MSN-...",
  "mission_status": "PLANNING",
  "status_url": "/api/v1/missions/MSN-...",
  "result_url": "/api/v1/missions/MSN-.../result",
  "timeline_url": "/api/v1/missions/MSN-.../timeline"
}
```

前端每2至3秒请求 `status_url`。`PLANNING`、`INVESTIGATING`、`EXECUTING`、`VERIFYING` 视为运行中状态；`ACTION_PENDING`、`COMPLETED`、`PARTIAL`、`FAILED`、`CANCELLED` 视为终态。进入终态后停止轮询并请求 `result_url`；调查过程中可请求 `timeline_url` 更新步骤展示。当前只读调查通常以 `ACTION_PENDING` 结束，表示方案已生成、等待后续审批或人工处理，不表示接口失败。不要通过刷新页面重新提交同一问题。

异步问答和异步调查都支持 `Idempotency-Key`。相同键重复提交会返回原任务，避免网络重试创建重复任务。默认 `AGENT_EXECUTION_MODE=background` 由FastAPI兼容执行；需要独立进程时改为 `worker` 并运行：

```bash
./.venv/bin/python -m maixu_agent.worker
```

Worker使用MySQL队列、租约和心跳领取任务；进程中断后其他Worker可接管过期租约，并从最近成功节点的检查点继续。

会话列表与任务列表都使用游标分页。请求 `GET /api/v1/assistant/sessions?limit=20` 后，把响应中的 `next_cursor` 原样传给下一次请求；`next_cursor=null` 表示没有下一页。

### 11.4 自动巡查

| 方法与路径 | 作用 | 是否调用模型 |
| --- | --- | --- |
| `GET /api/v1/monitoring/operating-scan` | 读取巡查开关、间隔、回看范围、最近状态和异常指纹 | 否 |
| `PUT /api/v1/monitoring/operating-scan` | 更新是否启用、巡查间隔和回看天数 | 否 |
| `POST /api/v1/monitoring/operating-scan/run-now` | 手动执行一次“SQL预扫描→异常变化判断→Agent调查” | 仅新异常或异常变化时调用 |
| `GET /api/v1/monitoring/operating-scan/runs?limit=20` | 读取巡查运行历史 | 否 |

`SKIPPED_NO_ANOMALIES` 表示SQL未发现异常；`SKIPPED_UNCHANGED` 表示异常集合与上次相同，因此没有重复调用模型；`SUCCEEDED` 且 `agent_triggered=true` 表示已启动Agent调查。

### 11.5 受控数据库工具

这些接口主要用于调试、验收和证据详情页。正常问答由Agent自主选择工具，前端不应替Agent编排调用顺序。调用前必须先创建任务，并把 `mission_no` 放入路径。

| POST路径后缀 | 工具作用 |
| --- | --- |
| `/tools/customer-orders` | 按客户名称、客户编码或订单号定位客户及相关订单 |
| `/tools/order-fulfillment-risk` | 查询订单未交数量、可用库存和履约缺口 |
| `/tools/inventory-availability` | 查询在库、预留、可用、安全库存和临期数量 |
| `/tools/expiring-inventory` | 查询指定天数内临期的库存批次 |
| `/tools/production-requirements` | 按BOM计算生产需求、损耗和物料缺口 |
| `/tools/production-capacity-risk` | 比较要求日期前的生产需求、可用产能和产能缺口 |
| `/tools/purchase-arrival-risk` | 判断采购预计到货是否满足业务要求日期 |
| `/tools/customer-credit-exposure` | 查询信用额度、应收、逾期和超限金额 |
| `/tools/quality-batch-risk` | 汇总批次投诉、受影响客户和库存风险 |
| `/tools/quality-batch-impact` | 追溯投诉客户、发货、库存批次和仓库明细 |
| `/tools/operating-scan` | 确定性扫描订单、库存、供应链、物流、销售、财务和质量异常 |
| `/tools/sales-trend` | 比较当前周期与上一周期的销售和发货指标 |
| `/tools/logistics-delay-risk` | 查询未交订单、发运状态和逾期天数 |

完整路径格式为 `/api/v1/missions/{mission_no}/tools/<后缀>`。每个工具的精确请求模型和响应字段以 `/openapi.json` 为准。

工具接口不会调用大模型，只执行预先定义的只读SQL并把查询结果写入证据链。它们需要一个已存在的任务号；任务不存在时返回404，请求字段错误时返回422。产品前端通常只展示工具调用和证据结果，不应由页面自行决定调用哪个工具。

### 11.6 统一错误响应

API错误统一返回：

```json
{
  "error_code": "VALIDATION_ERROR",
  "message": "Request validation failed",
  "retryable": false,
  "mission_no": null,
  "details": []
}
```

- `NOT_FOUND`：资源不存在，不应自动重试；
- `CONFLICT`：任务已经运行等状态冲突；
- `INVALID_REQUEST` / `VALIDATION_ERROR`：请求参数错误；
- `SERVICE_UNAVAILABLE`：调度器或依赖不可用，可以延迟重试；
- 业务任务失败不一定表现为HTTP错误，应同时读取任务状态和 `result.latest_run.error_message`。

### 11.7 前端实现边界

- 普通页面只调用Dashboard、任务、会话、异步问答、结果、时间线、证据和巡查接口；
- `/tools/*` 与同步调查接口主要供Swagger验收和后端调试；
- 浏览器开发环境可使用Vite代理，或将实际前端Origin加入 `.env` 的 `CORS_ALLOWED_ORIGINS` 后重启后端；
- 所有日期时间均为ISO 8601字符串，金额和置信度等Decimal字段在JSON中可能表现为字符串，前端不要用二进制浮点直接计算财务金额；
- 后端目前没有用户登录与权限接口，前端不得把“未登录”误写成“已授权”；身份和角色权限属于下一阶段能力。

### 11.8 数据来源与演示沙盒

前端左下角提供三种明确的数据来源：

- **真实连接**：连接当前企业数据库，Agent仅通过受控只读工具查询；不显示日期推进操作。
- **演示沙盒**：连接本地 `maixu_food` MySQL，可以推进模拟业务日期，并生成可重复的订单、库存批次、采购单、发票和质量投诉。
- **离线演示**：后端不可用时使用浏览器内置数据，不会访问或修改MySQL。

| 方法与路径 | 作用 |
| --- | --- |
| `GET /api/v1/demo/state` | 读取当前模拟日期、基准日期和最近推进时间 |
| `POST /api/v1/demo/advance` | 推进1、7或30天；确定性生成每日业务记录；可在完成后立即巡查 |
| `POST /api/v1/demo/reset` | 删除沙盒生成记录并恢复到基准日期，需要前端二次确认 |
| `POST /api/v1/demo/missions/{mission_no}/actions` | 从该任务已生成且有证据的候选方案创建白名单演示动作 |
| `GET /api/v1/demo/missions/{mission_no}/actions` | 查询任务对应的审批、执行和复验状态 |
| `POST /api/v1/demo/actions/{action_id}/approve` | 由模拟企业授权审批人审批；L3动作要求质量部与管理部双签 |
| `POST /api/v1/demo/actions/{action_id}/execute` | 携带 `Idempotency-Key` 幂等执行已批准动作 |
| `POST /api/v1/demo/actions/{action_id}/verify` | 重新读取业务数据并核验动作结果 |

推进请求体为 `{"days": 7, "run_monitoring": true}`。演示写接口只有在 `DEMO_SANDBOX_ENABLED=true` 且数据库名严格为 `maixu_food` 时才开放，真实企业部署必须设为 `false`。生成器以日期作为业务键，同一 `Idempotency-Key` 重试不会重复插入。巡查仍走正常的“SQL预扫描→异常指纹→必要时模型调查”链路。

演示动作只开放 `QUALITY_REINSPECTION_DRAFT` 和 `INVENTORY_HOLD_DRAFT`。后端会重新验证任务、候选方案、证据归属、目标生产批次和风险等级；前端传入的风险或审批结论不被信任。库存冻结为L3双签，质量复检为L2单签。执行接口要求幂等键，复验接口重新查询数据库而不是复用模型文本。

### 11.9 双层长期记忆

长期记忆与企业 MySQL 完全隔离，分为两层：

- **规则记忆**位于 `config/agent_memory.toml`，保存人工审查的企业规则、指标口径和展示偏好；运行中的 Agent 只读加载，不能自动修改。
- **案例记忆**位于本地 `agent-data/case_memory.sqlite3`，在证据校验通过的问答完成后，自动保存原问题、经营领域、业务实体、证据化结论、推荐方案和时间。运行库已被 Git 忽略，不会写入企业数据库；仓库仅跟踪包含虚构案例的 `case_memory.seed.sqlite3`，供合作者初始化演示环境。

`GET /api/v1/memory` 用于查看当前生效内容，可按 `scope_key` 过滤。系统不提供 `POST /api/v1/memory`；更新记忆需要人工编辑 TOML 并通过 Git 审查。可使用环境变量 `AGENT_MEMORY_FILE` 指向另一份配置。

新问题进入时，系统使用业务实体重合、经营领域重合和文本相似度进行混合评分，默认返回最多3个达到阈值的历史案例。历史案例只用于形成调查假设；Agent仍需查询当前数据库。自动保存的案例默认标记为 `UNVERIFIED`，没有后续复验数据时不得声称历史方案有效，也不得仅凭历史内容判断经营问题已经改善或恶化。

案例库可用 `AGENT_CASE_MEMORY_FILE` 改到其他受控目录，检索数量和阈值分别由 `AGENT_CASE_MEMORY_LIMIT`、`AGENT_CASE_MEMORY_MIN_SIMILARITY` 配置。

升级已有环境时，可将过去证据校验通过的问答一次性回填到独立案例库。脚本只读取成功的结构化 Agent 结果，不导入失败任务或原始业务表明细：

```bash
PYTHONPATH=backend/src ./.venv/bin/python scripts/backfill-case-memory.py
```

订单余额、库存、应收、销售结果等实时事实禁止写入规则记忆并当作长期有效事实。案例记忆可以保留带任务编号和时间的历史结论，但每轮仍必须重新调用数据库工具确认；任何历史记录都不能替代当前证据。

### 11.10 固定评测集与适配验收

仓库包含40条固定案例，覆盖查询、诊断、决策、巡查、歧义和数据缺口。先检查案例文件，再对当前运行中的后端执行小批量回归：

```bash
./.venv/bin/python backend/scripts/run_competition_evals.py --dry-run
./.venv/bin/python backend/scripts/run_competition_evals.py --limit 5
```

报告包含问题分类准确率、方案需求判断准确率、必需工具召回率、证据覆盖率、意外生成方案率、模型调用数、Token和耗时。企业接入前还应执行：

```bash
./.venv/bin/python backend/scripts/check_adapter.py
curl http://127.0.0.1:8000/api/v1/meta/adapter-health
```

只有适配契约全部通过，才表示核心 Agent 可以读取该企业的数据映射；这不等于任意 MySQL 可以零配置接入。
