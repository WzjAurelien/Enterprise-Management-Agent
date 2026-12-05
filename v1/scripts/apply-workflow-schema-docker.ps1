$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectDir = Split-Path -Parent $ScriptDir
$EnvFile = Join-Path $ProjectDir ".env"

if (-not (Test-Path $EnvFile)) {
    throw "Missing $EnvFile. Copy .env.example to .env first."
}

$RootPasswordLine = Get-Content $EnvFile | Where-Object {
    $_ -match '^MYSQL_ROOT_PASSWORD='
} | Select-Object -First 1

if (-not $RootPasswordLine) {
    throw "MYSQL_ROOT_PASSWORD is missing from $EnvFile"
}

$RootPassword = ($RootPasswordLine -split '=', 2)[1].Trim().Trim('"').Trim("'")
if (-not $RootPassword) {
    throw "MYSQL_ROOT_PASSWORD is empty in $EnvFile"
}

Push-Location $ProjectDir
try {
    function Invoke-MySqlQuery {
        param([Parameter(Mandatory = $true)][string]$Sql)
        $Output = & docker compose exec -T `
            -e "MYSQL_PWD=$RootPassword" mysql `
            mysql -uroot maixu_food -N -e $Sql
        if ($LASTEXITCODE -ne 0) {
            throw "MySQL query failed"
        }
        return ($Output | Out-String).Trim()
    }

    function Install-SqlFile {
        param([Parameter(Mandatory = $true)][string]$File)
        & docker compose exec -T `
            -e "MYSQL_PWD=$RootPassword" mysql `
            mysql -uroot maixu_food -e "SOURCE /docker-entrypoint-initdb.d/$File;"
        if ($LASTEXITCODE -ne 0) {
            throw "$File failed"
        }
        Write-Host "$File installed"
    }

    function Get-TableCount {
        param([Parameter(Mandatory = $true)][string]$TableCsv)
        return Invoke-MySqlQuery "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'maixu_food' AND FIND_IN_SET(table_name, '$TableCsv');"
    }

    if ((Get-TableCount "missions") -eq "1") {
        Write-Host "005_agent_workflow.sql is already installed"
    } else {
        Install-SqlFile "005_agent_workflow.sql"
    }

    $PlanColumns = Invoke-MySqlQuery "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = 'maixu_food' AND table_name = 'mission_plan_steps' AND column_name IN ('tool_name', 'tool_input');"
    if ($PlanColumns -eq "2") {
        Write-Host "006_plan_tool_contract.sql is already installed"
    } else {
        Install-SqlFile "006_plan_tool_contract.sql"
    }

    if ((Get-TableCount "conversation_sessions,conversation_messages") -eq "2") {
        Write-Host "007_conversation_memory.sql is already installed"
    } else {
        Install-SqlFile "007_conversation_memory.sql"
    }

    $UsageColumns = Invoke-MySqlQuery "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = 'maixu_food' AND table_name = 'agent_runs' AND column_name IN ('model_call_count', 'model_latency_ms');"
    if ($UsageColumns -eq "2" -and (Get-TableCount "monitoring_jobs") -eq "1") {
        Write-Host "008_monitoring_and_usage.sql is already installed"
    } else {
        Install-SqlFile "008_monitoring_and_usage.sql"
    }

    $MonitorColumns = Invoke-MySqlQuery "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = 'maixu_food' AND table_name = 'monitoring_jobs' AND column_name IN ('last_anomaly_fingerprint', 'last_anomaly_count', 'consecutive_skips');"
    if ($MonitorColumns -eq "3" -and (Get-TableCount "monitoring_runs") -eq "1") {
        Write-Host "009_incremental_monitoring.sql is already installed"
    } else {
        Install-SqlFile "009_incremental_monitoring.sql"
    }

    $Migrations = @(
        @{ File = "010_agent_runtime.sql"; Tables = "agent_jobs,agent_checkpoints,agent_plan_step_links"; Expected = "3" },
        @{ File = "011_agent_memory_and_evals.sql"; Tables = "agent_eval_results"; Expected = "1" },
        @{ File = "012_demo_sandbox.sql"; Tables = "demo_sandbox_state,demo_advance_runs,demo_generated_records"; Expected = "3" },
        @{ File = "013_production_capacity.sql"; Tables = "production_capacity_daily"; Expected = "1" },
        @{ File = "014_demo_action_loop.sql"; Tables = "demo_action_runs,demo_action_approvals"; Expected = "2" }
    )

    foreach ($Migration in $Migrations) {
        if ((Get-TableCount $Migration.Tables) -eq $Migration.Expected) {
            Write-Host "$($Migration.File) is already installed"
        } else {
            Install-SqlFile $Migration.File
        }
    }

    & docker compose exec -T `
        -e "MYSQL_PWD=$RootPassword" mysql `
        mysql -uroot maixu_food `
        -e "SOURCE /database-checks/workflow_schema_test.sql;"
    if ($LASTEXITCODE -ne 0) {
        throw "Workflow schema validation failed"
    }

    Write-Host "Docker workflow schema is up to date"
} finally {
    Pop-Location
}
