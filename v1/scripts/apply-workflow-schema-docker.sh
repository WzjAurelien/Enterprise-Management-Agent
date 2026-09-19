#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$PROJECT_DIR/.env"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE. Copy .env.example to .env first." >&2
  exit 1
fi

set -a
source "$ENV_FILE"
set +a

cd "$PROJECT_DIR"

mysql_query() {
  docker compose exec -T -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql \
    mysql -uroot maixu_food -N -e "$1"
}

apply_sql() {
  local file="$1"
  docker compose exec -T -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql \
    mysql -uroot maixu_food < "$PROJECT_DIR/database/init/$file"
  echo "$file installed"
}

table_count() {
  local table_csv="$1"
  mysql_query "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'maixu_food' AND FIND_IN_SET(table_name, '$table_csv');"
}

if [[ "$(table_count 'missions')" == "1" ]]; then
  echo "005_agent_workflow.sql is already installed"
else
  apply_sql "005_agent_workflow.sql"
fi

plan_columns="$(mysql_query "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = 'maixu_food' AND table_name = 'mission_plan_steps' AND column_name IN ('tool_name', 'tool_input');")"
if [[ "$plan_columns" == "2" ]]; then
  echo "006_plan_tool_contract.sql is already installed"
else
  apply_sql "006_plan_tool_contract.sql"
fi

if [[ "$(table_count 'conversation_sessions,conversation_messages')" == "2" ]]; then
  echo "007_conversation_memory.sql is already installed"
else
  apply_sql "007_conversation_memory.sql"
fi

usage_columns="$(mysql_query "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = 'maixu_food' AND table_name = 'agent_runs' AND column_name IN ('model_call_count', 'model_latency_ms');")"
if [[ "$usage_columns" == "2" && "$(table_count 'monitoring_jobs')" == "1" ]]; then
  echo "008_monitoring_and_usage.sql is already installed"
else
  apply_sql "008_monitoring_and_usage.sql"
fi

monitor_columns="$(mysql_query "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = 'maixu_food' AND table_name = 'monitoring_jobs' AND column_name IN ('last_anomaly_fingerprint', 'last_anomaly_count', 'consecutive_skips');")"
if [[ "$monitor_columns" == "3" && "$(table_count 'monitoring_runs')" == "1" ]]; then
  echo "009_incremental_monitoring.sql is already installed"
else
  apply_sql "009_incremental_monitoring.sql"
fi

for migration in \
  "010_agent_runtime.sql:agent_jobs,agent_checkpoints,agent_plan_step_links" \
  "011_agent_memory_and_evals.sql:agent_eval_results" \
  "012_demo_sandbox.sql:demo_sandbox_state,demo_advance_runs,demo_generated_records" \
  "013_competition_upgrade.sql:production_capacity_daily" \
  "014_demo_action_loop.sql:demo_action_runs,demo_action_approvals"
do
  file="${migration%%:*}"
  table_csv="${migration#*:}"
  expected="$(awk -F',' '{print NF}' <<< "$table_csv")"
  if [[ "$(table_count "$table_csv")" == "$expected" ]]; then
    echo "$file is already installed"
  else
    apply_sql "$file"
  fi
done

docker compose exec -T -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql \
  mysql -uroot maixu_food < "$PROJECT_DIR/database/checks/workflow_schema_test.sql"

echo "Docker workflow schema is up to date"
