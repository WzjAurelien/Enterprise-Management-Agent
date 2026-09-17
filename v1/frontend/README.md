# v1/frontend：麦序食品经营闭环 Agent 演示前端

极简风格的经营数字员工控制台，覆盖后端 v1 已实现的全部前端可用接口。
视觉上用一条持续流动的三维闭环表达「证据约束的规划—行动—验证」（E-PAV）机制，
交互上强调过程可见：计划版本、工具轨迹、证据编号、风险门控结论都能逐步展开。

## 1. 技术选型

| 关注点 | 选择 | 说明 |
| --- | --- | --- |
| 构建 | Vite 5 + TypeScript 5（严格模式） | `tsc -b` 与 `vite build` 都可以独立通过 |
| 视图 | React 18 + react-router-dom 6（Hash 路由） | 构建产物可直接静态托管，不需要服务端 fallback |
| 样式 | Tailwind CSS 3 | 设计令牌集中在 `tailwind.config.js`，无 UI 组件库依赖 |
| 动效 | **纯 CSS**（12KB 级），不引入动效库 | 见下方「为什么不用动效库」 |
| 打包 | 路由级 `lazy` + react/vendor 分包 | 首包 gzip ≈ 90KB，页面分片按需加载 |
| 数据 | 自建轻量 fetch 客户端 + `useAsyncData` / `usePolling` | 不引入状态管理库，行为可预测 |

### 为什么不用动效库

界面里的动效只有两类：**淡入/上浮**（列表与卡片入场）和**位移**（抽屉与弹层）。
这类动效交给 CSS 合成器处理即可，不需要 JS 参与；而引入动效库的代价是：

- 体积：framer-motion 的独立分片 gzip 约 40KB；
- 渲染：`motion` 组件每次渲染都要生成内联样式（实测迁移后内联样式数 1 → 0）；
- 主线程：JS 驱动的动画每一帧都要占用主线程，列表较长时与滚动争用。

迁移后逐个入场的延迟用 CSS `nth-child` 规则表达（见 `index.css` 的 `.stagger-list`），
既不写内联样式也不需要在 JS 里为每一项算延迟。

**更重要的是它顺带消除了两个真实事故的共同根源**：抽屉遮罩残留导致整页不可点、
以及路由切换后整页空白 —— 两者都是因为依赖了动效库的 `exit` 回调。
现在所有出场都是「随开关直接挂载 / 卸载」，动画只做入场；
即使动画失效，最坏也只是没有动效，不会出现不可点或空白。

### 为什么 `vite.config.mjs` 而不是 `.ts`

Vite 会用 esbuild 先把 `.ts` 配置打包成临时文件再加载；在禁止子进程管道的受限环境里
这一步会以 `spawn EPERM` 失败。改用 `.mjs` 后由 Node 原生加载，不依赖 esbuild 服务。
代价是配置本身没有类型检查，但该文件只有几十行且很少改动。

## 2. 启动

```bash
cd v1/frontend
npm install            # 依赖仅安装在本目录，缓存见下
npm run dev            # http://127.0.0.1:5173
```

后端联调（推荐先启动后端，前端会自动识别）：

```bash
cd v1
cp .env.example .env                     # 修改三个本地开发密码
docker compose up -d mysql
python3.12 -m venv .venv && ./.venv/bin/pip install -e './backend[dev]'
./.venv/bin/uvicorn maixu_agent.api.main:app --app-dir backend/src --host 127.0.0.1 --port 8000
```

Windows 上的等价命令（PowerShell）：

```powershell
cd v1
docker compose up -d mysql
& "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe" -m venv .venv
.\.venv\Scripts\pip.exe install -e "./backend[dev]"
.\.venv\Scripts\python.exe -m uvicorn maixu_agent.api.main:app --app-dir backend/src --host 127.0.0.1 --port 8000
```

开发服务器已把 `/api` 与 `/health` 代理到 `http://127.0.0.1:8000`，浏览器不跨域。
后端端口不同时用环境变量覆盖：

```bash
VITE_DEV_API_TARGET=http://127.0.0.1:8010 npm run dev
```

生产构建与本地预览：

```bash
npm run build          # 输出到 dist/
npm run preview        # http://127.0.0.1:4173
```

### 2.1 本机部署时踩到的五个坑

1. **`.env` 里成本字段留空会让后端启动失败。**
   `LLM_INPUT_COST_PER_MILLION=` / `LLM_OUTPUT_COST_PER_MILLION=` 是空字符串，
   而 `Settings` 把这两个字段声明为 `Decimal | None`，pydantic 解析空串会抛
   `decimal_parsing` 错误。请把这两行**注释掉或填数字**，不要留 `KEY=`。
2. **镜像源会把 `mysql:8.4` 拉断。**
   若 `docker compose up -d mysql` 报
   `failed to copy: httpReadSeeker: failed open ... EOF`，说明配置的 registry-mirrors
   不稳定。本仓库提供覆盖文件改用本机已有镜像：
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.local.yml up -d mysql
   ```
   目标版本仍是 8.4 LTS；本项目用到的能力（`utf8mb4_0900_ai_ci`、`CHECK` 约束、JSON、
   窗口函数）在 8.0.16+ 上完全一致，底座冒烟结果见下。
3. **容器内的密码变量名是 `MYSQL_PASSWORD`，不是 `MYSQL_APP_PASSWORD`。**
   另外 `mysql -umaixu_app` 走 socket 会落到 `@localhost` 而认证失败，必须加 `-h 127.0.0.1`：
   ```bash
   docker exec -i maixu-mysql sh -lc \
     'mysql -h 127.0.0.1 -umaixu_app -p"$MYSQL_PASSWORD" maixu_food' \
     < database/checks/smoke_test.sql
   ```
   （PowerShell 不支持 `<` 重定向，用 `Get-Content ... -Raw | docker exec -i ...`。）
4. **`fixture` Provider 要求任务文本里出现订单号**，详见 2.2 节。
5. **种子数据的中文曾经是坏的（已修复，需要重建数据卷）。**
   中文列（客户名、商品名、仓库名等）在库里显示成 `åŽŸå‘³å¯é¢‚`，且**无法通过文本层
   反变换修复**：MySQL 官方镜像的 entrypoint 执行 `database/init/*.sql` 时，导入连接的
   字符集不保证是 utf8mb4，文件里的 UTF-8 字节被按 latin-1 解码后存库，中间还混入
   C1 控制字符（latin-1 与 cp1252 的混合产物）。修复方式是在 `002_seed_data.sql`
   开头加 `SET NAMES utf8mb4;`，然后重建数据卷：
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.local.yml down -v
   docker compose -f docker-compose.yml -f docker-compose.local.yml up -d mysql
   ```
   注意：只在 initdb.d 的其他脚本里声明 `SET NAMES` 无效——那些文件本身就是用错误的
   字符集读进来的，**声明必须是该文件的第一条语句**。已用真实数据库验证：修复后
   232 个文本列中「疑似双重编码」为 0 列（修复前 56 列）。防回归测试见
   `backend/tests/test_contracts.py::test_seed_data_declares_utf8mb4_session_charset`。

### 2.2 启用真实大模型（DeepSeek）

只填 `LLM_API_KEY` 是不够的：`AGENT_PROVIDER` 决定用哪个 Provider，默认值是 `fixture`。
`FixtureModelProvider` 是确定性桩，不做意图理解，只用正则从任务文本里抓
`SO-\d{8}-\d{3}` 订单号，抓不到就直接抛
`Fixture provider requires an order number in the task`，**配置 API Key 不会改变它的行为**。

正确的切换方式（脚本会重写 `.env` 里这四项）：

```bash
cd v1
./scripts/configure-deepseek.sh          # 写入 AGENT_PROVIDER=deepseek
# 或手工把 .env 改成：
#   AGENT_PROVIDER=deepseek
#   LLM_BASE_URL=https://api.deepseek.com
#   LLM_API_KEY=sk-...
#   LLM_MODEL=deepseek-flash
```

改完**必须重启 Uvicorn**：`get_settings()` 带 `lru_cache`，不重启仍会用旧配置。
重启后确认生效：

```bash
curl -s http://127.0.0.1:8000/api/v1/meta/capabilities
# agent_mode 应为 LLM，provider_name 应为 deepseek
```

`deepseek-flash` 是 DeepSeek 的无版本号模型 ID，可用；`agent_mode=FIXTURE` 时前端的
「运行模式」卡片会明确显示「固定 Provider」，切到 LLM 后显示「真实大模型」。

#### 真实模型暴露出的三个输出契约问题（已修复）

用 `deepseek-flash` 跑「最近公司有哪些需要优先处理的经营问题？」这类模糊任务时，
连续踩到三个坑，都会让**整次调查连同已完成的工具调用与证据一起失败**：

| 现象 | 原因 | 修复 |
| --- | --- | --- |
| `severity` 校验失败，`input_value='None'` | 模型把枚举字段写成 `"None"` / `"N/A"` / `"Moderate"` | `GroundedFinding` 增加归一化校验：大小写折叠、别名映射（`NONE→INFO`、`MODERATE→MEDIUM`），无法识别按 `INFO` 处理 |
| `findings` 校验失败，`at most 20 items ... not 22` | 模型多给了几条建议 | `GroundedAnswer` 的超限字段改为截断保留（`findings`/`data_gaps` 20 条、`next_questions` 10 条），上限仍由字段声明约束 |
| `SolutionPortfolio` 报 `Invalid JSON: control character (\u0000-\u001F) found while parsing a string` | 模型在 JSON 字符串值里输出**未转义的换行符**（违反 JSON 规范） | `_structured_call` 改用 `json.loads(content, strict=False)` 后交给 pydantic 校验：只放宽"字符串内出现控制字符"，结构错误仍然报错 |

这是三次真实失败、三次定位、三次修复的完整记录；证据见
`backend/tests/test_deepseek_provider.py` 与 `backend/tests/test_agent_graph.py`。

配套改动：`_synthesize` 只对 `pydantic.ValidationError` 降级（丢掉模型建议，保留由执行器
按工具结果生成的事实与证据）；**引用未知证据仍然必须失败**，不会掩盖幻觉引用。
另外 `_build_deterministic_answer` 现在会真正使用记录里的 `severity`，没有时按
`fulfillment_status` 推断（`SHORTAGE→HIGH`）。

修复后同一条模糊任务的实测结果：

```text
provider=deepseek model=deepseek-flash agent_mode=LLM
calls=10 in=63546 out=29025 latency=133588ms
plan_v=1 steps=6 observations=6
validation passed=True coverage=1.0 supported=22/22
findings=20 candidates=4 risks=4（推荐 L2 REQUIRE_APPROVAL）
中文零乱码，商品名/客户名全部正确
```

> 一次模糊任务约 4～7 万输入 + 3 万输出 token、耗时 1～3 分钟。

### 2.3 终态与结果的写入顺序

只读调查的最后阶段是「生成方案 → 风险审查 → 写运行结果」。
**结果与终态在同一个数据库事务里写入**（`AgentRepository.finish_run`：
先 `UPDATE agent_runs SET output_payload, run_status='SUCCEEDED'`，
同一事务再 `UPDATE missions SET mission_status`），因此两者原子生效，
不存在"状态已终态但结果还没落库"的中间态。

历史上这里有过一个真实缺陷：`complete_plan` 在图执行结束时就先把
`mission_status` 写成 `ACTION_PENDING`，而结果要到最后一步才写，
真实模型下这段窗口实测**长达约 100 秒**。当时前端按「进入终态就停止轮询」实现，
于是长期停在「任务已结束，但该运行没有返回结构化结果」——**即使后端随后成功**。
根因已在上面的写入顺序中修掉。

轮询仍保留第二个条件，用于兜住状态与结果短暂不一致，以及真正失败的情形：

```text
停止轮询 ⇔ mission_status 进入终态【且】latest_run.run_status != "RUNNING"
```

`useMissionPoll` 在 mission_status 已是终态时会先探一次 `result_url`，只要
`result` 仍为空且 `run_status === "RUNNING"` 就继续每 2.5 秒轮询；同时保留 6 分钟
总超时，避免后端卡死时页面无限请求。修复后实测：`terminal state: true (103957ms)`，
读到 40 条真实证据、`Provider deepseek`，界面正常渲染计划/方案/风险/时间线。

失败态也做了区分：`run_status === "FAILED"` 时直接展示失败原因与已消耗的调用与 Token，
而不是含糊的"没有返回结构化结果"。

> 后端仍可改进的点：让 `ACTION_PENDING` 延后到方案与风险审查落库之后再置位，
> 这样任何只看 mission_status 的调用方都不会误判。前端已经能兼容两种情况。

### 2.4 大模型的网络重试（已修复）

真实调用中出现过：

```text
[SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol (_ssl.c:1010)
```

单次结构化调用要跑 20～30 秒，连接被中途掐断与请求内容无关，但一次断连会让整次调查
失败并丢掉全部证据（实测该次任务已消耗 10 次调用）。现在 `OpenAICompatibleProvider`
对 **传输层异常**（`httpx.TransportError`：SSL EOF、连接重置、读写超时）按
`LLM_MAX_RETRIES`（默认 2）退避重试，并且**重试不计入 `model_call_count`**，
用量统计不会虚增。HTTP 状态码错误（401/400/429）不重试，避免把鉴权或配额问题
拖成长任务。测试见 `backend/tests/test_deepseek_provider.py`。

### 2.5 会话与任务的关联（已修复，含历史数据）

**现象**：某些会话打开后右侧过程面板完全空白，只有你自己那句话；提交后的提示是
「任务已结束，但该运行没有返回结构化结果」。

**根因**（用运行期探针定位，不是猜的）：`ConversationRepository.start_turn` 写入本轮
USER 消息时**不写 `mission_id`**，只有成功后才由 `finish_turn` 把 `mission_id` 写在
ASSISTANT 消息上。于是调查一旦失败（或进程中断导致 `finish_turn` 从未执行），这条会话
与它的任务就**永久失去关联**：会话里既没有助手回复、也没有任何任务号，前端无从知道
该显示哪个任务，用户的提问看起来"消失了"。

探针证据（`window.__mxAssistant`，仅 DEV 模式暴露）：

```text
成功会话: sessionMissionNos=[null, "MSN-20260916-372BE2003F"]   ← 助手消息带任务号
失败会话: sessionMissionNos=[null]                              ← 完全没有任务线索
```

**两处修复**：

1. 后端 `start_turn` 接受 `mission_id` 并在写 USER 消息时一并落库；
   `prepare_assistant_turn` 改为**先建任务、再写本轮消息**。这样任何终态（含失败）
   都能从会话反查到任务；
2. 前端增加兜底路径：消息里拿不到任务号时，按
   `mission.objective.conversation == session_id` 扫描任务列表反查。
   这同时救回了修复前产生的历史脏数据（已实测：旧的 `CONV-20260916-79FBEA2DA8`
   现在能正确解析到 `MSN-20260916-BC0569DBC8`，并显示失败原因）。

失败会话现在的渲染：`已失败` 状态 + 完整错误文本 + 已消耗的模型调用与 Token，
而不是含糊的"没有结果"。

回归测试：`backend/tests/test_conversation_linking.py`（两个用例分别覆盖成功与失败链路，
需要 MySQL，数据库不可用时自动跳过；Provider 被固定为 `fixture`，不消耗真实额度）。

> 排查这类时序问题的工具：`scripts/cdp-probe.mjs` 会逐个点击会话并打印
> `window.__mxAssistant` 的轮询与面板状态，比对着界面猜快得多。

### 2.6 编排层优化：容错与并行（实测对比）

11 次真实运行暴露出两个编排层问题，修完后用同一个模糊任务复测：

| 指标 | 优化前（11 次运行） | 优化后 |
| --- | --- | --- |
| 是否有结构化结果 | 8/11（3 次失败，全部落在最后一步） | 连续成功 |
| **模型调用次数** | 固定 **10** 次 | **6~7** 次（−35%） |
| **输入 token** | 平均 **55,000** | **33,800~38,200**（−31%） |
| 工具观测 | 6 次（**6 次模型往返**） | 6 次（**2 次模型往返**，并行执行） |
| 模型耗时 | 平均 115 秒 | 95~104 秒 |
| 结果完整性 | 20 发现 / 4 方案 | 20 发现 / 4 方案，`coverage=1.0` |

**修复一：模型输出契约容错 + 终态降级**

契约规则明确为：**模型产出的对象用 `extra="ignore"`，我们自己构造或对外接收的对象才用 `extra="forbid"`**。
`NextActionDecision` 早就用了 `ignore`（注释里也写了原因），但这条规则没有贯彻到其他模型输出模型上。

- `GoalSpec` / `AgentPlan` / `AgentPlanStep` / `GroundedFinding` / `GroundedAnswer`
  / `ProposedAction` / `CandidateSolution` / `SolutionPortfolio` 统一改为 `ignore`；
- `ProposedActionType` 增加归一化：大小写折叠、别名映射（`INVENTORY_HOLD → INVENTORY_HOLD_DRAFT`、
  `WAREHOUSE_TRANSFER → WAREHOUSE_TRANSFER_DRAFT`）、自动补 `_DRAFT`，无法识别时退化为
  只读复核（**不会伪造业务承诺**）；
- `solution_key` 归一化为合法标识符；候选超过 5 个截断；键重复去重；推荐键悬空时退化到第一个候选；
- `AgentService.investigate` 里 `propose_solutions` 包上降级：失败时 `solution_portfolio=null`
  但**保留全部证据与发现**，并把原因写进 `solution_portfolio_error`；运行仍记为成功。
  前端「候选方案」标签页据此显示"方案生成已降级"，而不是让人误以为整次任务失败。

> ⚠️ 实现陷阱：`str(ProposedActionType.INVENTORY_HOLD_DRAFT)` 在 Python 3.11+ 下返回
> `"ProposedActionType.INVENTORY_HOLD_DRAFT"` 而不是值，会让归一化把合法动作误判成无法识别
> （表现为高风险动作被评成 L0）。必须取 `value.value`，已有回归测试覆盖。

**修复二：一步多工具，并行执行**

`NextActionDecision` 增加 `tool_calls`（兼容原有单调用写法，`requested_calls` 统一去重归一）。
`_execute_selected` 先串行落库计划步骤（快），再用 `ThreadPoolExecutor` 并发执行查询，
`max_parallel_tool_calls`（默认 4）限制并发度，并同时受剩余预算约束（超预算截断、把原因反馈给模型）。
观测按请求顺序回填，**同一份输入产生同样的轨迹**，便于复现与审计。

工具层可安全并发的依据：每次调用用 `uuid4` 生成 `invocation_no`，无实例可变状态，
数据库连接由 SQLAlchemy 连接池独立分配。

提示词同时明确要求"把互相独立、输入不依赖其他查询输出的只读查询合并到一次 `tool_calls`"，
并禁止同一步内出现重复调用或依赖关系。

回归测试：`backend/tests/test_model_output_tolerance.py`（22 项契约容错）与
`backend/tests/test_parallel_tools.py`（8 项：并发峰值、预算截断、白名单硬拒绝、
批内去重、降级保留证据、正常路径不受影响）。

### 2.7 网络故障的排查结论与重试加固

**现象**：任务以 `[SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol`
失败。逐层排查如下（结论都有实测支撑，不是推测）：

1. **不是代码没生效**：确认服务 8000 的进程启动时间晚于代码修改时间，且 `_post_with_retry` 在调用路径上。
2. **重试确实执行了但不够**：那次运行 `model_call_count=1`、总耗时 19.5 秒 ≈ 3 次尝试 + 1.5/3 秒退避，
   说明是**连续三次都断连**，重试预算（2 次）被耗尽。
3. **不是模型名或鉴权问题**：`GET /models` 返回 `deepseek-flash` 与 `deepseek-v4-pro`；
   `deepseek-flash` / `deepseek-chat` / `deepseek-reasoner` 三个名字都能返回 200。
4. **那个 `400 Bad Request` 是排查脚本自己造成的**，不是产品缺陷：
   DeepSeek 要求使用 `response_format={"type":"json_object"}` 时**提示词里必须出现 "json" 字样**。
   我的最小探测载荷没写，于是稳定返回
   `Prompt must contain the word 'json' in some form to use 'response_format' of type 'json_object'`。
   生产请求的 system 提示词里本来就写了 "Return JSON matching this schema"，因此不受影响
   （用真实形状的载荷复测返回 200）。

**结论**：这是真实的上游链路抖动（本机到 `api.deepseek.com` 的连接会不可预期地被掐断），
与请求内容无关。应对方式是让重试足够宽：

- `llm_max_retries` 默认从 2 提升到 **4**（共 5 次尝试）；
- 退避改为**指数增长 + 封顶 + ±30% 抖动**（`min(1.5 × 2^(n-1), 8s)`），
  抖动可避免多个并发调用同步重连；
- `429 / 500 / 502 / 503 / 504 / 408 / 409 / 425` 也纳入重试；其余 4xx 不重试，
  避免把鉴权或请求体错误拖成长任务。

加固后用同一条问题复测：**6 次模型调用、80.5 秒、35,238 输入 token、
`coverage=1.0`、20 条发现、4 个候选方案**，是至今最快的一次。
回归测试见 `backend/tests/test_deepseek_provider.py`：
`test_default_retry_budget_survives_repeated_ssl_eof`（连续 3 次 SSL 断连后第 4 次成功）
与 `test_server_errors_and_rate_limits_are_retried`（参数化覆盖 429/500/502/503/504）。

> 若上游持续不可用，重试也无法凭空恢复。此时前端会显示失败原因与已消耗用量，
> 并提供「重新运行」入口——这是基础设施故障，不是任务逻辑问题。

### 2.8 通道判定与验证结果
真实后端可用时，页面左下角状态胶囊显示「真实后端 / 后端与数据库连接正常」，可强制切换。
判断前端拿的是真实数据还是演示数据，最直接的判据是证据编号：

- 真实数据写入 MySQL，编号形如 `EVD-DC9B404A…`（32 位十六进制）；
- 演示数据使用 `EV-DEMO-0001` 这类可读编号。

已完成的端到端验证（MySQL → FastAPI → 前端）：

```text
# 数据库底座（database/checks/smoke_test.sql）
schema_table_count 47 / agent_view_count 6
order_shortage   SO-20260916-001 FG-CROISSANT-60  open 300  available 160  shortage 140
credit_exposure  CUS-001  limit 300000  overdue 230000  projected 354000  over 54000
expiring_inventory LOT-CRO-HZ-20260330  available 90  expiry 2026-09-28  days 12
quality_signal   B-DAN-20260820-A  complaints 3  high_severity 1

# 后端（fixture Provider）
POST /assistant/ask-async → 202，INVESTIGATING → ACTION_PENDING（约 3 秒）
result: plan_version=1 observations=1 coverage=1.0 passed=True findings=2
        candidates=2 risk_assessments=2 recommended=review_and_coordinate
timeline: 9 事件（MISSION_CREATED / AGENT_RUN / PLAN_CREATED / PLAN_STEP×2 /
          TOOL_INVOCATION / POLICY_DECISION×2 / ARTIFACT_CREATED）
evidence: EVD-… ×2，confidence=1.0，含 SHA-256 哈希

# 前端（强制 real 通道）
证据编号 EVD-… 出现 4 处，EV-DEMO- 出现 0 处 ⇒ 确认渲染真实数据
首页/任务中心/巡查页：3 个任务、模型用量 3 次运行、巡查历史为空（与后端返回一致）
```

> 受限环境提示：若 `npm install` 报 `EPERM ... _cacache`，说明默认缓存目录不可写，
> 用 `npm install --cache ./.npm-cache` 把缓存放进工作区即可。

## 3. 数据通道：真实后端 + 内置演示数据

页面左下角的状态胶囊显示当前数据来源，点击可切换：

| 通道 | 触发方式 | 行为 |
| --- | --- | --- |
| 自动（默认） | 启动时探测 `GET /health` | 返回 `{"status":"ok","database":"connected"}` 时走真实接口，否则回退演示数据 |
| 强制真实后端 | 手动切换 | 始终请求 `/api/v1/*`，后端未启动时页面会显示明确错误 |
| 强制演示数据 | 手动切换 | 完全离线演示，内容与接口结构一致 |

选择会记录在 `localStorage`，刷新后保持。演示数据服务（`src/api/mock.ts`）在内存中
复刻了后端的状态机与返回结构：

- `POST /assistant/ask-async` → `PLANNING` → `INVESTIGATING`（计划 v1）→ 约 15 秒后
  生成计划 v2（模拟「新证据触发重规划」）→ 约 20 秒进入 `ACTION_PENDING` 终态；
- 数值全部取自 `v1/database/init/002_seed_data.sql` 的模拟企业事实：
  可颂缺口 140 箱、杭州仓 90 箱 12 天后到期、黄油可用 45 KG（需求 112 KG）、
  星港咖啡逾期应收 230,000 元使信用敞口达到 354,000 元（超额度 54,000 元）、
  B-DAN-20260820-A 批次 7 日内 3 条未关闭投诉；
- 预置 5 条历史任务，覆盖 `COMPLETED` / `PARTIAL` / `ACTION_PENDING` 三种终态，
  便于展示状态分布与游标分页；新提交的任务会按时间推进状态并持久化到 `localStorage`。

演示数据只用于界面演示，不代表真实大模型能力；`meta/capabilities.agent_mode` 为
`FIXTURE` 时会以「固定 Provider」标签明确标注。

## 4. 页面与接口对应

导航收敛为四项，任务中心已并入经营助手：

| 页面 | 路由 | 使用接口 |
| --- | --- | --- |
| 经营看板 | `/` | `GET /dashboard/charts`（图表与 KPI，一次取回全部分组） |
| 经营助手 | `/assistant` | `POST /assistant/ask-async`、`GET /missions/{no}`（轮询）、`/result`、`/timeline`、`/evidence`、`GET /assistant/sessions`、`/sessions/{id}`、`GET /missions`（左侧「任务」分栏，游标分页 + 状态筛选） |
| 巡查 | `/monitoring` | `GET/PUT /monitoring/operating-scan`、`POST .../run-now`、`GET .../runs`、`GET /metrics/model-usage` |
| 系统能力 | `/capabilities` | `GET /meta/capabilities`、`GET /metrics/model-usage`、`GET /metrics/agent-quality` |

**为什么把任务中心并进助手**：同一个任务原本在两个页面都能打开、都显示时间线与证据，
客户的心智是"我提了个问题 → 看结果"，不需要先理解"任务"这个抽象层。
现在助手左侧是「对话 / 任务 / 巡查」三档，任务档带状态筛选与游标分页。
旧路径 `/missions` 重定向到 `/assistant`（`Missions.tsx` 保留但未挂路由）。

**为什么把用量与工具契约移到「系统能力」**：模型用量是成本视角、
工具契约是技术自证，都不属于客户每天要看的东西。

**看板的图表可勾选**：客户关心的重点随角色与场景变化，固定摆几张图必然有一半是噪音。
五张可选图表（订单交付缺口 / 仓库库存 / 临期分布 / 低于安全库存 / 库存品类构成）
由 `GET /dashboard/charts` **一次取回全部数据**，勾选与取消只切换渲染、不重新请求；
选择结果写入 localStorage，刷新后保持。布局随选中数量自适应：单图占满整行，
多图两列——单图时若仍用两列会拉出一张又宽又扁的图。

图表全部自绘（纯 CSS + 内联 SVG），不引入图表库：
这里只需要横向条、堆叠条与一个环形图，图表库的体积与默认风格
（阴影、网格、图例）都与当前极简米白风格冲突，覆盖成本高于自绘。
数据量只有十几到二十几行，因此直接标注数值，不做坐标轴与网格。

**一个容易忽略的口径问题**：图表全部锚定 `v_simulation_context.simulation_date`，
不锚定系统当前时间。演示沙盒会把模拟日期推进到未来（种子订单是 9/14~9/16，
模拟日期已到 9/25），用 `CURDATE()` 计算"当前进行中"会得到空结果。
所有库存与缺口计算复用已有的只读视图（`v_inventory_position`、
`v_expiring_inventory`、`v_order_fulfillment_risk`），不在接口里重算，
避免与 Agent 工具形成第二套口径。

> 图表注意：`BarChart` 默认所有条**共用刻度**。若按每行各自的最大值缩放，
> 6030 与 210 会画成一样长，属于误导性的图表。

`ACTION_PENDING` 在界面上的文案是「等你批准」，`FAILED` 是「未成功」，
`INVESTIGATING` 是「正在查证」——状态术语一律翻译成客户语言。

### 轮询与终态

前端每 2.5 秒请求 `status_url`，`PLANNING` / `INVESTIGATING` / `EXECUTING` / `VERIFYING`
视为运行中；`ACTION_PENDING` / `COMPLETED` / `PARTIAL` / `FAILED` / `CANCELLED` 视为终态。

停止轮询的条件是「mission_status 进入终态 **且** `latest_run.run_status != "RUNNING"`」：
后端先准备结果、再写入终态，因此正常情况下终态到达时结果已经可读；
保留第二个条件是为了兜住"状态与结果短暂不一致"的窗口，并用 `useMissionResume`
做自愈重探，避免出现"任务已结束但没有结构化结果"的空面板。

**终态由风险门控决定，不是"只要调查成功"**：

| 推荐方案的风险判定 | 终态 | 含义 |
| --- | --- | --- |
| `REQUIRE_APPROVAL` / `REQUIRE_DUAL_APPROVAL` | `ACTION_PENDING` | 方案已生成，等待负责人确认 |
| `DRAFT_ONLY`（只读复核，L0/L1） | `COMPLETED` | 无需审批，已交付 |
| 方案生成降级（没有可审批对象） | `COMPLETED` | 证据与风险分级仍然完整交付 |
| 未取得足够证据 | `PARTIAL` | 附缺证据说明与已消耗用量 |

只看**推荐方案**，不看备选：备选里存在需审批的路径不应把任务挂进审批队列。

界面明确提示：`ACTION_PENDING` 代表方案已生成、等待审批，**不是接口失败**；
`run_status === "FAILED"` 时直接展示失败原因与已消耗的调用与 Token。
超过 6 分钟仍未结束会停止轮询并提示「轮询已暂停」，避免页面无限请求。

### 不做的事

- 页面不调用 `/tools/*` 调试接口，也不替 Agent 编排工具顺序；
- 不解析或展示模型私有思维链，只展示结构化计划、工具调用、证据与风险结论；
- 金额、置信度等 Decimal 字段一律按字符串处理，仅做格式化展示，不做二进制浮点运算；
- 后端当前没有登录与权限接口，界面不会把「未登录」写成「已授权」。

## 5. 目录结构

```text
v1/frontend/
├── index.html
├── vite.config.mjs            Vite 配置（含 /api 代理与分包）
├── tailwind.config.js         设计令牌：色板、字体、缓动、关键帧
├── scripts/
│   ├── cdp-check.mjs          CDP 端到端校验：提交问题→轮询→方案/风险/证据/时间线
│   ├── cdp-evidence.mjs       CDP 证据抽屉校验
│   ├── cdp-real.mjs           强制真实后端通道跑一次问答，断言渲染的是 EVD- 真实证据
│   ├── cdp-real-pages.mjs     真实通道下巡检首页/任务中心/巡查页
│   ├── cdp-probe.mjs          逐个会话打印 window.__mxAssistant 探针（定位时序问题）
│   ├── cdp-diagnose.mjs       逐个会话打印过程面板文本（定位"面板空白"）
│   ├── cdp-failed.mjs         验证失败会话展示的是失败原因而不是空面板
│   └── cdp-pages.mjs          演示通道下巡检首页与巡查页
└── src/
    ├── api/
    │   ├── types.ts           与 /openapi.json 对应的类型契约
    │   ├── channel.ts         通道探测与手动切换
    │   ├── client.ts          双通道请求客户端（真实 / 演示）
    │   ├── mock.ts            内置演示数据服务（含状态机推进）
    │   └── demoData.ts        演示语料：计划、方案、风险、证据、时间线
    ├── components/
    │   ├── layout/
    │   │   ├── AppShell             顶部导航、通道状态、页面转场
    │   │   └── PageErrorBoundary    页面级错误边界（渲染异常不再白屏）
    │   ├── mission/
    │   │   ├── DrawerShell          抽屉外壳（遮罩随开关挂载，不残留）
    │   │   ├── MissionProcessDrawer 调查过程抽屉，可加载任意任务
    │   │   ├── MissionInspector     计划 / 发现 / 方案 / 风险 / 时间线
    │   │   ├── EvidenceDrawer       证据链明细
    │   │   └── TimelineStream       审计时间线
    │   └── ui/                Card / Motion(纯 CSS 动效) 等基础件
    ├── hooks/                 useAsyncData、usePolling、useChannel、useMissionPoll
    ├── lib/format.ts          数值/时间格式化与语义标签映射
    └── pages/                 Home、Assistant、Monitoring、Capabilities
```

`Capabilities`（系统能力）承载工具契约、模型用量与质量评测。
这些属于"证明 Agent 可靠"的材料，从客户主路径上移开，避免看板与助手页被技术细节占满。
`Missions.tsx` 仍保留但未挂路由：任务中心已收敛进经营助手左侧的「任务」分栏，
旧路径 `/missions` 重定向到 `/assistant`。

## 6. 动效说明

- **三维闭环**：八个阶段节点构成轨道，证据粒子沿轨道流动，中心线框核代表确定性验证器；
  节点从中心到外围依次点亮表示流程推进，悬停标签会同步高亮对应节点并显示该阶段说明。
- **页面转场**：路由切换使用 `AnimatePresence` + 自定义 `cubic-bezier(0.22, 1, 0.36, 1)` 缓动。
- **列表与面板**：`StaggerGroup` / `StaggerItem` 逐项进场，指标数字用 `requestAnimationFrame`
  直接更新文本节点（不逐帧触发 React 渲染）。
- **运行状态**：调查中显示呼吸光点、已耗时与扫描动画，让长任务有可感知的时间锚点。
- **可访问性**：遵循 `prefers-reduced-motion`，用户系统设置降低动效时全部动画降到瞬时。

## 7. 端到端自检

`scripts/cdp-check.mjs` 用 CDP 驱动真实 Chromium 走完整链路（需先 `npm run dev`）：

```bash
# 启动一个带调试端口的无头浏览器
"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" \
  --headless=new --disable-gpu --remote-debugging-port=9222 \
  --user-data-dir=.tmp/cdp-profile about:blank

node scripts/cdp-check.mjs http://127.0.0.1:9222 .tmp
```

校验内容（最近一次运行结果）：

```text
composer input: typed
composer submit: submitted
running state visible: true (22ms)
terminal state reached: true (21247ms)
result summary: missionNo=MSN-...-0041 coverage=true pendingHint=true modelCalls=7 次
solutions panel: 推荐方案 / 临期库存优先 / 追加生产 均渲染
risk panel: R = w1 公式、风险等级、命中规则均渲染
evidence chip clicked: EV-DEMO-0001 → 抽屉显示 6 条证据、SHA-256 哈希与载荷 JSON
timeline: 计划 v1、计划 v2（含变更原因）、工具调用、风险审查、交付物均渲染
```

连接真实后端时改用 `scripts/cdp-real.mjs`（会强制 real 通道并断言渲染的是 `EVD-` 真实证据）：

```bash
node scripts/cdp-real.mjs http://127.0.0.1:9222 .tmp
node scripts/cdp-real-pages.mjs http://127.0.0.1:9222 .tmp   # 首页/任务中心/巡查页
```

## 8. 后续可以继续做的

- 后端补上审批状态流转后，在任务详情里增加审批单操作与执行后复验对比；
- 用 `/openapi.json` 生成 TS 类型（`openapi-typescript`）替代手写 `types.ts`，纳入 CI；
- 三维场景增加「方案 Pareto 前沿」视图，把多目标比较做成可交互散点；
- 为大列表补虚拟滚动；为演示录制一套固定的截图基线做视觉回归。
