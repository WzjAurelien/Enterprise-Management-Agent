# v1：麦序食品经营闭环 Agent 基础

目标数据库版本为 MySQL 8.4 LTS。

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

当前已经完成数据库、标准视图、模拟数据、LangGraph动态调查循环和11个受控经营工具。FastAPI既能接收具体经营任务，也能发起主动经营体检；DeepSeek先生成初始调查方向，随后每取得一次工具观察就重新选择“继续调用一个工具、重规划或结束”。确定性执行器负责白名单、调用预算、防重复、证据校验和事实输出。调查完成后，大模型生成2至5个候选方案，确定性风险评分器给出L0至L3风险等级和审查要求。计划、运行时步骤、工具调用、哈希证据、方案和风险判断均写入MySQL审计链。

当前能力覆盖订单、库存、采购、生产、物流状态、销售趋势、客户信用、应收、质量信号和质量批次影响追溯。定时巡查默认关闭；启用后每60分钟先执行确定性SQL扫描，异常集合未变化时跳过大模型。真实审批、正式业务执行、多目标Pareto排序和执行后复验仍属于后续阶段，当前系统不会直接修改业务表。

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
git clone https://github.com/JIANGXIADADAO/lxywzj.git
cd lxywzj/v1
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
- 数据库结构和模拟数据变更必须新增迁移或更新初始化SQL，不能上传物理数据库文件；
- 提交前至少运行 `./.venv/bin/pytest backend -q`；
- 修改API响应模型后同步检查 `/openapi.json` 和前端类型。
