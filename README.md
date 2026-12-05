# 中小企业经营闭环 Agent

**项目状态（v1 / 0.3.0）**。这是一个可本地运行的经营 Agent 原型，已实现经营看板、异步调查、证据追溯、风险门控和巡查。演示沙盒可对质量复检草稿、库存冻结两种动作完成审批、执行和复验。真实企业接入目前仅支持只读调查，正式审批系统、业务写接口和组织权限体系仍待实现。

MySQL 中的业务记录、案例记忆种子和审批演练均来自虚构的麦序食品。默认后端使用 `fixture` Provider 返回预设的模型响应，调查工具仍会查询本地 MySQL。前端离线演示使用内置数据模拟看板、调查进度和结果。验证大模型推理需另行配置 DeepSeek。

## 快速启动

Windows合作者请直接使用 [`v1/docs/deployment-windows.md`](v1/docs/deployment-windows.md)，所有命令均为PowerShell，可从零完成Docker MySQL、Python后端、React前端、案例种子、数据库迁移和DeepSeek配置。

完整运行需要两个本地服务：MySQL 8.4 保存模拟业务数据和Agent审计记录，FastAPI提供前端接口。数据库必须运行，但不需要复制任何人的数据库物理目录；仓库中的初始化SQL会自动重建相同的表结构和模拟数据。

安装以下依赖，并确认端口 `3306`、`8000` 和 `5173` 可用。

- Git
- 支持 Docker Compose 的运行环境，或 macOS 上通过 Homebrew 安装的 `mysql@8.4`
- Python 3.12
- Node.js 20 或 22，以及 npm

```bash
git clone https://github.com/WzjAurelien/Enterprise-Management-Agent.git
cd Enterprise-Management-Agent/v1

cp .env.example .env
chmod 600 .env
# 编辑 .env，将三个 replace_with... 示例密码改为仅用于本机开发的密码
test -f agent-data/case_memory.sqlite3 || \
  cp agent-data/case_memory.seed.sqlite3 agent-data/case_memory.sqlite3
```

使用 Docker 启动 MySQL，在 `docker compose ps` 显示 `healthy` 后继续。

```bash
docker compose up -d mysql
docker compose ps
```

macOS 已安装 Homebrew `mysql@8.4` 时，也可以在 `v1` 使用以下启动方式。

```bash
./scripts/bootstrap-local.sh
./scripts/apply-workflow-schema-local.sh
./scripts/smoke-local.sh
```

初始化只需执行一次。已有本地数据库时，使用 `./scripts/mysql-local.sh start` 启动。

在 `v1` 安装、测试并启动后端。

```bash
python3.12 -m venv .venv
./.venv/bin/pip install -e './backend[dev]'
./.venv/bin/pytest backend -q

./.venv/bin/uvicorn maixu_agent.api.main:app \
  --app-dir backend/src --host 127.0.0.1 --port 8000 --reload
```

打开以下地址确认启动成功：

- API文档：<http://127.0.0.1:8000/docs>
- 健康检查：<http://127.0.0.1:8000/health>
- OpenAPI：<http://127.0.0.1:8000/openapi.json>

另开一个终端，从仓库根目录启动前端。

```bash
cd v1/frontend
npm ci
npm run typecheck
npm run build
npm run dev            # http://127.0.0.1:5173
```

`vite.config.mjs` 已把 `/api` 与 `/health` 代理到本机 8000，浏览器不跨域。
默认自动模式下，后端不可用时会回退到内置演示数据。界面左下角可手动切换三种数据来源
（真实连接 / 演示沙盒 / 离线演示）。

`.env.example` 默认使用不调用外部模型的 `fixture` Provider，足够完成前端开发和接口联调。需要验证真实大模型时，每位开发者在自己的 `.env` 中配置自己的DeepSeek密钥，不得通过Git、聊天或日志共享密钥。

Windows第一次部署请按 [`v1/docs/deployment-windows.md`](v1/docs/deployment-windows.md) 执行；macOS/Linux参照 [`v1/docs/deployment.md`](v1/docs/deployment.md)。架构与API细节见 [`v1/README.md`](v1/README.md)，全部公开接口的用途、参数、异步轮询、分页和统一错误格式见 [`v1/README.md` 第11节](v1/README.md#11-前端api说明)。

前端推荐调用链是：

1. 首页请求 `GET /api/v1/dashboard/summary`；
2. 用户提问时请求 `POST /api/v1/assistant/ask-async`；
3. 使用响应中的 `status_url` 轮询任务状态；
4. 任务进入终态后请求 `result_url`，需要过程展示时请求 `timeline_url`，需要原始数据依据时请求 `/api/v1/missions/{mission_no}/evidence`。

Swagger页面用于人工调试，`/openapi.json` 是前端生成类型和客户端的机器可读契约。不要从Swagger网页抓取字段，也不要让浏览器直接编排底层工具调用。

## 设计目标

本项目验证一种非侵入式的企业经营数字员工：通过只读方式连接企业现有 MySQL，将订单、库存、客户、采购、生产、质量和财务数据映射为统一经营视图。Agent 不只发现异常，还要理解模糊经营目标、自主制定调查计划、调用受控工具、推动审批和执行，并用处理后的业务数据验证结果。

当前版本以虚构的“麦序食品有限公司”为演示企业。它是一家位于江浙沪的区域型烘焙食品生产与经销企业，拥有一座工厂、两个仓库，并主要服务连锁咖啡、便利店、经销商和酒店客户。

围绕“可直接验收的数字员工”而不是聊天问答，系统需要形成以下完整循环：

1. 接收管理者的模糊任务，或由监控规则主动发现经营异常；
2. 提取目标、约束、风险边界和成功标准；
3. 生成带依赖关系的结构化计划，并在新证据出现后保留版本、重新规划；
4. 调用订单、库存、采购、生产、财务和质量工具获取可追溯证据；
5. 比较可执行方案，按照权限策略自动处理低风险动作并提交高风险审批；
6. 通过企业业务 API 或模拟执行器落实已批准动作；
7. 重新读取经营数据，验证任务是否真正完成；
8. 交付方案、审批单、执行记录、处理前后指标和审计报告。

首个产品落点是食品生产与经销企业，但核心能力通过稳定数据契约、工具契约和模型适配接口复用于其他中小型生产、批发和零售企业。

## 技术创新方向

- **证据约束的规划—行动—验证框架**：大模型负责目标理解和动态规划，确定性验证器要求每个关键判断绑定数据证据，并在证据不足或约束冲突时触发重规划。
- **多目标经营方案算法**：先用库存、信用、质量和审批等硬约束排除不可执行方案，再基于交付率、临期损失、资金风险和执行成本计算 Pareto 候选集。
- **风险自适应行动门控**：根据金额影响、可逆性、权限敏感度和数据置信度决定自动查询、生成草稿、单人审批或多人审批，模型本身不能绕过策略。

上述机制都必须通过对照实验和业务指标验证，不能只以“使用了某个 Agent 框架”作为创新依据。

## 当前版本

- [`v1/README.md`](v1/README.md)：初版方案、范围和运行方法
- [`v1/CHANGELOG.md`](v1/CHANGELOG.md)：版本变更记录
- `v1/database/init/`：MySQL 建表、演示数据、标准接入视图和只读账号初始化脚本

### 0.3.0（2026-09-17）

- **Agent调查**：动态 ReAct 循环支持独立工具并行调用、动态预算、计划步骤匹配、重复调用拦截、超时与取消，不再依赖固定次数的简单循环。
- **可靠运行**：增加MySQL任务队列、独立Worker、租约心跳、幂等请求、节点检查点、失败重试和从最近成功节点恢复。
- **证据与方案**：经营结论继续由数据库证据约束；候选方案补齐负责人、时限、完成标准、推荐理由和L0-L3确定性风险门控。
- **主动经营**：增加Agent质量指标、增量巡查、异常指纹去重，以及可推进1/7/30天并立即巡查的演示沙盒。
- **双层记忆**：人工规则保存在只读TOML；成功问答自动沉淀到独立案例库，新问题按实体、领域和文本相似度检索历史案例，但仍需重新查询当前数据。
- **前端体验**：重构经营助手、任务中心、任务详情和巡查入口，持续展示计划、工具调用、证据与清晰的主方案/备选方案，并修复路由黑屏、来源切换和文字闪烁。

真实人工审批、正式业务执行、执行后指标复验和用户权限体系仍在后续阶段。
任务以「方案已生成、等待审批」（`ACTION_PENDING`）结束**是当前版本的终点，不是缺陷**。

### 界面与性能调整（2026-09-17）

- **风格改为米白极简**：底色由深色改为米白，去掉三维主视觉与全部装饰动效
  （呼吸光点、脉冲环、扫描扫光、径向光晕、玻璃模糊），圆角与 1px 描边分层。
- **信息层级按客户视角重排**：任务中心收敛进经营助手左侧的「任务」分栏；
  经营看板只保留四个数（等你批准 / 已完成 / 需要跟进 / 证据覆盖率）与一个待办列表；
  模型用量与工具契约移入新增的「系统能力」页。状态术语一律翻译成客户语言。
- **调查过程随处可查**：任何列表点一行都能打开调查过程抽屉，
  巡查运行记录同样可点开，看到那次巡查的计划、工具轨迹与证据。
- **清理死依赖与分包**：移除 three.js / @react-three/fiber / @react-three/drei；
  动效改用纯 CSS（不再依赖动效库）；四个页面按路由懒加载，
  首包 gzip 由 112KB 降至约 90KB。
- **两个真实缺陷已修**：抽屉遮罩关闭后残留导致整页不可点；
  任务终态改为由风险门控决定（只读复核计 `COMPLETED`，需审批动作计 `ACTION_PENDING`）。
- **模型交互的两个硬约束已写入文档**：DeepSeek 的 `reasoning_tokens` 也计入
  `max_tokens`（输出上限过小会导致正文被截断），且输出上限与
  `AGENT_INVESTIGATION_TIMEOUT_SECONDS` 必须同步放宽。详见 `v1/backend/README.md`。


## 产品边界

- 不替换企业原有 ERP、CRM 或财务系统。
- 不要求 Agent 自动猜测任意数据库结构；真实落地由实施人员完成一次性字段映射。
- 指标计算、库存计算、权限校验和正式执行由确定性程序完成。
- 大模型负责意图理解、计划生成、工具选择、跨领域推理、动态重规划和交付物组织。
- Agent 只能调用经过授权、具有结构化输入输出的工具，不能任意执行 SQL 或直接修改业务表。
- 高风险动作必须经过人工审批；“工具调用成功”不等于任务完成，必须用业务指标复验。
- 第一版不包含工资、税务、总账、设备维护、电商广告和消费者会员体系。
