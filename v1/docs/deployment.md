# 麦序食品经营 Agent 部署手册

本文档面向第一次拉取仓库的合作者。推荐使用 Docker 部署 MySQL，后端与前端直接在本机运行，避免不同 macOS MySQL 环境带来的差异。

## 1. 最终会启动什么

| 服务 | 默认地址 | 用途 |
| --- | --- | --- |
| MySQL 8.4 | `127.0.0.1:3306` | 模拟企业数据、任务、证据和运行审计 |
| FastAPI | `http://127.0.0.1:8000` | Agent 与前端 API |
| React/Vite | `http://127.0.0.1:5173` | 演示前端 |

首次联调保持 `AGENT_PROVIDER=fixture`，不需要大模型密钥，也不会产生 Token 费用。数据库、API、异步任务、证据、方案和前端流程均可运行；确认基础链路正常后再切换 DeepSeek。

## 2. 环境要求

安装并确认以下命令可用：

```bash
git --version
docker --version
docker compose version
python3.12 --version
node --version
npm --version
```

建议版本：

- Python `3.12.x`；
- Node.js `20 LTS` 或 `22 LTS`；
- Docker Desktop、OrbStack或其他支持 `docker compose` 的运行环境；
- 空闲端口 `3306`、`8000`、`5173`。

macOS检查端口占用：

```bash
lsof -nP -iTCP:3306 -sTCP:LISTEN
lsof -nP -iTCP:8000 -sTCP:LISTEN
lsof -nP -iTCP:5173 -sTCP:LISTEN
```

如果命令有输出，先确认是否是本项目已有服务。不要同时启动两个MySQL或两个后端。

## 3. 推荐部署：Docker MySQL

### 3.1 拉取代码

```bash
git clone https://github.com/WzjAurelien/Enterprise-Management-Agent.git
cd Enterprise-Management-Agent/v1
```

已有仓库：

```bash
cd Enterprise-Management-Agent
git status
git pull --ff-only
cd v1
```

如果 `git status` 有未提交修改，先提交、暂存或备份，不要直接覆盖。

### 3.2 创建本机配置

```bash
cp .env.example .env
chmod 600 .env
```

编辑 `.env`，至少替换前三个示例密码：

```env
MYSQL_ROOT_PASSWORD=仅用于本机演示的root密码
MYSQL_APP_PASSWORD=仅用于本机演示的应用密码
MYSQL_AGENT_PASSWORD=仅用于本机演示的只读密码
AGENT_PROVIDER=fixture
```

不要提交 `.env`。首次部署不要填写 DeepSeek Key，先用 fixture 验证完整链路。

### 3.3 初始化共享案例记忆

```bash
test -f agent-data/case_memory.sqlite3 || \
  cp agent-data/case_memory.seed.sqlite3 agent-data/case_memory.sqlite3
```

种子库只有虚构的麦序食品案例。运行库会随问答自动增长，已被Git忽略。

### 3.4 启动并等待 MySQL

```bash
docker compose up -d mysql
docker compose ps
```

首次启动通常需要20至60秒。重复执行下面命令，直到状态显示 `healthy`：

```bash
docker compose ps
```

若未变为healthy：

```bash
docker compose logs --tail=100 mysql
```

首次创建数据卷时，`database/init/001-014` 会自动建立业务表、模拟数据、Agent运行结构、产能数据、演示沙盒和审批执行闭环。不要在正常更新时执行 `docker compose down -v`，它会删除整个演示数据库。

### 3.5 安装并测试后端

```bash
python3.12 -m venv .venv
./.venv/bin/pip install --upgrade pip
./.venv/bin/pip install -e './backend[dev]'
./.venv/bin/pytest backend -q
```

测试全部通过后启动后端：

```bash
./.venv/bin/uvicorn maixu_agent.api.main:app \
  --app-dir backend/src --host 127.0.0.1 --port 8000 --reload
```

保持该终端运行。另开终端验收：

```bash
curl -sS http://127.0.0.1:8000/health
curl -sS http://127.0.0.1:8000/api/v1/meta/capabilities
curl -sS http://127.0.0.1:8000/api/v1/meta/adapter-health
curl -sS http://127.0.0.1:8000/api/v1/memory/cases?limit=2
```

期望结果：健康检查包含 `"status":"ok"`，能力接口的 `agent_mode` 为 `FIXTURE`，适配检查为 `ready: true`，案例接口返回虚构历史案例。

### 3.6 安装并启动前端

另开终端：

```bash
cd Enterprise-Management-Agent/v1/frontend
npm ci
npm run build
npm run dev
```

打开：

- 前端：<http://127.0.0.1:5173>
- API文档：<http://127.0.0.1:8000/docs>

Vite会把 `/api` 和 `/health` 代理到 `127.0.0.1:8000`，一般不需要额外配置CORS。

### 3.7 前端联调验收

1. 左下角数据来源选择“演示沙盒”或“真实连接”，不要选择离线演示；
2. 首页应显示“后端与数据库连接正常”；
3. 进入经营助手，提问“最近公司有哪些需要优先处理的经营问题？”；
4. 页面应持续显示计划、工具调用和证据，而不是只有等待动画；
5. 任务结束后应看到结论、主方案、备选方案、负责人、时限和完成标准；
6. 任务中心应能打开该任务的完整时间线与证据；
7. 再次提出相似问题时，后端会检索案例记忆，但仍重新查询当前数据库。
8. 对包含 `QUALITY_REINSPECTION_DRAFT` 或 `INVENTORY_HOLD_DRAFT` 的质量任务，打开“执行闭环”页签；前者完成单签，后者分别用质量部和经营管理部审批人双签；
9. 执行后点击复验，确认页面展示执行前后库存、冻结批次数和逐项通过结果；重复点击执行不应产生第二次业务变更。

真实连接模式不显示写操作页签；上述审批执行只用于本地 `maixu_food` 演示沙盒。

## 4. 启用 DeepSeek

基础流程通过后，在 `v1` 目录运行：

```bash
./scripts/configure-deepseek.sh
```

脚本会隐藏输入并把密钥写入权限为600的本机 `.env`，不会把密钥放进Shell历史。完成后重启FastAPI，再检查：

```bash
curl -sS http://127.0.0.1:8000/api/v1/meta/capabilities
```

`agent_mode` 应变为 `LLM`。不得把 `.env`、密钥、请求授权头或包含密钥的日志提交到Git。

## 5. 已有环境更新到最新代码

### 5.1 通用更新

```bash
git status
git pull --ff-only
cd v1
./.venv/bin/pip install -e './backend[dev]'
cd frontend
npm ci
npm run build
cd ..
```

如果本机尚无案例运行库：

```bash
test -f agent-data/case_memory.sqlite3 || \
  cp agent-data/case_memory.seed.sqlite3 agent-data/case_memory.sqlite3
```

### 5.2 Docker已有数据卷

初始化SQL不会自动作用到已有数据卷。更新代码后执行：

```bash
docker compose up -d mysql
./scripts/apply-workflow-schema-docker.sh
```

脚本会检测 `005-014` 是否已安装，只补缺失结构，最后运行结构检查。

### 5.3 Homebrew已有本机数据库

```bash
./scripts/mysql-local.sh start
./scripts/apply-workflow-schema-local.sh
./scripts/smoke-local.sh
```

然后重启后端与前端。若8000端口仍是旧进程，浏览器可能继续看到旧接口；用 `lsof` 确认端口进程后再停止对应后端。

## 6. 不使用Docker：macOS Homebrew MySQL

仅在无法使用Docker时采用：

```bash
brew install mysql@8.4
cd Enterprise-Management-Agent/v1
cp .env.example .env
# 编辑三个本机密码
./scripts/bootstrap-local.sh
./scripts/smoke-local.sh
```

`bootstrap-local.sh` 会在 `v1/mysql-data/` 创建独立数据目录并安装 `001-014`，不会使用系统或其他项目的MySQL数据目录。之后按照第3.5和3.6节启动后端与前端。

如果启动失败，先看：

```bash
tail -100 mysql-error.log
lsof -nP -iTCP:3306 -sTCP:LISTEN
```

Homebrew MySQL在部分macOS版本上可能出现运行时兼容问题；遇到无明确SQL错误的崩溃时优先切回Docker路径，不要反复删除 `mysql-data/`。

## 7. 运行模式

默认 `.env`：

```env
AGENT_EXECUTION_MODE=background
```

FastAPI会在本进程执行后台任务，最适合本地演示。如果改为：

```env
AGENT_EXECUTION_MODE=worker
```

必须另开终端启动Worker，否则任务会一直停在队列中：

```bash
PYTHONPATH=backend/src ./.venv/bin/python -m maixu_agent.worker
```

## 8. 常见故障

### 3306端口被占用

表现：MySQL容器无法启动或本机脚本误判。

```bash
lsof -nP -iTCP:3306 -sTCP:LISTEN
docker compose ps
```

只保留一套MySQL。不要在Docker MySQL运行时再启动Homebrew MySQL。

### 8000端口接口还是旧版本

表现：新接口404/405，或Swagger仍显示旧模型。

```bash
lsof -nP -iTCP:8000 -sTCP:LISTEN
```

停止该端口的旧Uvicorn，再从当前 `v1` 目录启动后端。仅仅完成编译或测试不会自动替换正在运行的旧进程。

### 前端显示离线数据或请求失败

- 确认FastAPI终端仍在运行；
- 请求 `curl -sS http://127.0.0.1:8000/health`；
- 确认前端通过 `npm run dev` 启动，而不是直接打开构建文件；
- 左下角数据来源选择真实连接或演示沙盒；
- 如果后端使用其他端口：`VITE_DEV_API_TARGET=http://127.0.0.1:新端口 npm run dev`。

### 数据表不存在

- 新Docker数据卷：检查 `docker compose logs mysql`；
- 旧Docker数据卷：运行 `./scripts/apply-workflow-schema-docker.sh`；
- Homebrew数据库：运行 `./scripts/apply-workflow-schema-local.sh`。

### 问答一直不结束

- 查看 `GET /api/v1/missions/{mission_no}/runtime`；
- `worker`模式必须启动独立Worker；
- DeepSeek模式检查网络与API额度；
- 可先切回 `AGENT_PROVIDER=fixture` 区分模型问题和系统问题。

### 重置演示数据库

`docker compose down -v` 会删除全部容器数据库，只能在确认不需要本地任务和演示进度时使用。更推荐使用前端演示沙盒的重置按钮，它只清理沙盒生成记录。

## 9. 提交前检查

```bash
./.venv/bin/pytest backend -q
./.venv/bin/python backend/scripts/run_competition_evals.py --dry-run
cd frontend
npm run build
cd ..
git diff --check
git status --short
```

禁止提交：`.env`、DeepSeek Key、`mysql-data/`、`case_memory.sqlite3`运行库、WAL/SHM、日志、PID、socket和真实企业数据。仓库中的 `case_memory.seed.sqlite3` 只能包含虚构演示案例。
