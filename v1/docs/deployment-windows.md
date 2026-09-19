# Windows 从零部署手册

本文档适用于 Windows 10/11 合作者，所有命令都在 **PowerShell** 中执行。推荐架构是：Docker Desktop运行MySQL，本机Python运行FastAPI，本机Node.js运行React前端。

## 1. 安装软件

需要安装：

1. Git for Windows；
2. Docker Desktop，并启用WSL 2后端；
3. Python 3.12，安装时勾选“Add Python to PATH”；
4. Node.js 20 LTS或22 LTS。

打开新的PowerShell确认：

```powershell
git --version
docker --version
docker compose version
py -3.12 --version
node --version
npm --version
```

如果 `docker` 不可用，先启动Docker Desktop，等待左下角显示Engine running。

## 2. 拉取项目

```powershell
Set-Location $HOME\Desktop
git clone https://github.com/WzjAurelien/Enterprise-Management-Agent.git
Set-Location .\Enterprise-Management-Agent\v1
```

已有仓库则执行：

```powershell
Set-Location $HOME\Desktop\Enterprise-Management-Agent
git status
git pull --ff-only
Set-Location .\v1
```

如果 `git status` 显示本地修改，不要直接覆盖，先和项目成员确认。

## 3. 创建配置文件

```powershell
Copy-Item .env.example .env
notepad .env
```

至少修改前三行。为减少Shell和Docker解析问题，本机演示密码建议只使用大小写字母和数字：

```env
MYSQL_ROOT_PASSWORD=LocalRootPassword123
MYSQL_APP_PASSWORD=LocalAppPassword123
MYSQL_AGENT_PASSWORD=LocalReadonlyPassword123
AGENT_PROVIDER=fixture
```

保存并关闭记事本。`.env` 已被Git忽略，禁止把它发给其他人或提交到仓库。

## 4. 初始化共享案例记忆

```powershell
if (-not (Test-Path .\agent-data\case_memory.sqlite3)) {
    Copy-Item .\agent-data\case_memory.seed.sqlite3 `
        .\agent-data\case_memory.sqlite3
}
```

种子库只有虚构案例。本机运行库会随着问答自动增加，但不会进入Git。

## 5. 启动MySQL

确认Docker Desktop已启动，然后执行：

```powershell
docker compose up -d mysql
docker compose ps
```

首次初始化通常需要20至60秒。重复执行 `docker compose ps`，直到MySQL状态出现 `healthy`。

如果一直不是healthy：

```powershell
docker compose logs --tail=100 mysql
```

不要随意运行 `docker compose down -v`，`-v` 会删除全部本地演示数据库。

## 6. 安装并启动后端

仍在 `Enterprise-Management-Agent\v1` 目录：

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -e "backend[dev]"
.\.venv\Scripts\python.exe -m pytest backend -q
```

测试通过后启动后端：

```powershell
.\.venv\Scripts\python.exe -m uvicorn maixu_agent.api.main:app `
    --app-dir backend/src --host 127.0.0.1 --port 8000 --reload
```

这个PowerShell窗口必须保持运行。另开一个PowerShell验收：

```powershell
curl.exe -sS http://127.0.0.1:8000/health
curl.exe -sS http://127.0.0.1:8000/api/v1/meta/capabilities
curl.exe -sS http://127.0.0.1:8000/api/v1/meta/adapter-health
curl.exe -sS "http://127.0.0.1:8000/api/v1/memory/cases?limit=2"
```

预期：健康检查包含 `"status":"ok"`，能力接口的 `agent_mode` 为 `FIXTURE`，适配检查为 `ready: true`，案例接口不是报错页面。

## 7. 安装并启动前端

再开一个PowerShell：

```powershell
Set-Location $HOME\Desktop\Enterprise-Management-Agent\v1\frontend
npm ci
npm run build
npm run dev
```

打开：

- 前端：<http://127.0.0.1:5173>
- 后端文档：<http://127.0.0.1:8000/docs>

前端开发服务器会自动把 `/api` 和 `/health` 代理到8000端口，不需要手工修改请求地址。

## 8. 完整验收

1. 前端左下角选择“演示沙盒”；
2. 首页应显示后端与数据库连接正常；
3. 点击推进1天，确认模拟日期和巡查结果更新；
4. 进入经营助手，提问“最近公司有哪些需要优先处理的经营问题？”；
5. 等待时应持续看到计划和工具调用；
6. 完成后应看到证据化结论、主方案、备选方案、负责人、时限和完成标准；
7. 任务中心应能打开对应任务的时间线与证据；
8. 再问一次相似问题，Agent会检索历史案例，但仍重新查询当前MySQL数据。
9. 打开一条包含质量复检或库存冻结候选动作的质量任务，在“执行闭环”页签创建动作；
10. 质量复检使用一名质量审批人；库存冻结分别使用质量经理和总经理完成双签；
11. 执行并复验，确认页面显示执行前后可用库存、冻结批次数和每条验收标准；使用同一幂等键重试不应重复执行。

上述写操作只允许“演示沙盒”。切换到“真实连接”后不应显示执行闭环写操作。

## 9. 启用DeepSeek

先确保Fixture流程完全正常。停止后端（在后端窗口按 `Ctrl+C`），然后：

```powershell
notepad .env
```

修改：

```env
AGENT_PROVIDER=deepseek
LLM_BASE_URL=https://api.deepseek.com
LLM_API_KEY=你自己的Key
LLM_MODEL=deepseek-flash
```

保存后重新执行第6节的Uvicorn命令。检查：

```powershell
curl.exe -sS http://127.0.0.1:8000/api/v1/meta/capabilities
```

`agent_mode` 应为 `LLM`。不得截图、上传或提交 `.env`。

## 10. 更新已有部署

停止前后端进程后：

```powershell
Set-Location $HOME\Desktop\Enterprise-Management-Agent
git status
git pull --ff-only
Set-Location .\v1

.\.venv\Scripts\python.exe -m pip install -e "backend[dev]"

Set-Location .\frontend
npm ci
npm run build
Set-Location ..
```

如果运行案例库不存在：

```powershell
if (-not (Test-Path .\agent-data\case_memory.sqlite3)) {
    Copy-Item .\agent-data\case_memory.seed.sqlite3 `
        .\agent-data\case_memory.sqlite3
}
```

已有Docker数据卷不会自动执行新增初始化SQL，需要运行：

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\apply-workflow-schema-docker.ps1
```

完成后重新启动后端和前端。

可再执行固定评测集的结构检查；它不会调用模型：

```powershell
.\.venv\Scripts\python.exe backend\scripts\run_competition_evals.py --dry-run
```

需要实际回归前5条案例时，先确认后端正在运行，再执行：

```powershell
.\.venv\Scripts\python.exe backend\scripts\run_competition_evals.py --limit 5
```

## 11. 常见问题

### Docker Desktop无法启动

- 在Windows功能中启用“适用于Linux的Windows子系统”和“虚拟机平台”；
- 在BIOS中启用CPU虚拟化；
- 执行 `wsl --update` 后重启电脑；
- Docker Desktop设置中启用“Use the WSL 2 based engine”。

### 3306、8000或5173端口被占用

```powershell
Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object LocalPort -In 3306,8000,5173 |
    Select-Object LocalAddress,LocalPort,OwningProcess
```

查询具体进程：

```powershell
Get-Process -Id 进程号
```

不要同时运行另一套MySQL、旧后端或旧前端。确认进程身份后再关闭对应程序。

### PowerShell禁止运行ps1

只对当前窗口临时放行：

```powershell
Set-ExecutionPolicy -Scope Process Bypass
```

不要为了本项目修改整台电脑的永久执行策略。

### 后端显示数据库连接失败

```powershell
docker compose ps
docker compose logs --tail=100 mysql
```

确认MySQL为healthy，并确认 `.env` 的三个密码在首次创建数据卷后没有被随意修改。若修改过密码，仅改 `.env` 不会自动修改已有MySQL用户。

### 新接口404或405

通常是8000端口仍运行旧后端。查看占用进程，停止旧窗口，再从最新的 `v1` 目录启动Uvicorn。

### 前端显示离线演示

- 确认8000端口健康检查成功；
- 确认使用 `npm run dev`，不要双击HTML文件；
- 左下角切换为“演示沙盒”或“真实连接”；
- 如果后端改到其他端口：

```powershell
$env:VITE_DEV_API_TARGET="http://127.0.0.1:8010"
npm run dev
```

### npm ci失败

确认Node为20或22，删除的只能是可重建依赖目录：

```powershell
Remove-Item -Recurse -Force .\node_modules -ErrorAction SilentlyContinue
npm ci
```

不要删除 `package-lock.json`。

### 完全重置演示数据库

以下命令会删除本机全部任务、证据、巡查记录和模拟推进数据，仅在明确不需要时使用：

```powershell
docker compose down -v
docker compose up -d mysql
```

## 12. 停止服务

- 后端和前端窗口分别按 `Ctrl+C`；
- 停止MySQL但保留数据：

```powershell
docker compose stop mysql
```

- 下次启动：

```powershell
docker compose up -d mysql
```
