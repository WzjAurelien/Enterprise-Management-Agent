# Agent 案例记忆数据

`case_memory.seed.sqlite3` 是比赛演示用的共享种子库，只包含虚构的麦序食品问答案例，可以提交到 Git。

首次拉取后，在 `v1` 目录执行：

```bash
cp agent-data/case_memory.seed.sqlite3 agent-data/case_memory.sqlite3
```

Windows PowerShell：

```powershell
Copy-Item .\agent-data\case_memory.seed.sqlite3 `
  .\agent-data\case_memory.sqlite3
```

后端运行时只修改 `case_memory.sqlite3`。该运行库及其 `-wal`、`-shm` 文件已被 Git 忽略，避免日常问答持续产生版本变更。

真实企业部署必须通过 `AGENT_CASE_MEMORY_FILE` 指向仓库外的受控目录，不得把真实经营案例提交到此种子库。
