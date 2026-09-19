#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
MYSQL="$(brew --prefix mysql@8.4)/bin/mysql"

set -a
source "$PROJECT_DIR/.env"
set +a

existing="$(
  MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
    -h127.0.0.1 -P3306 -umaixu_app maixu_food -N \
    -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'maixu_food' AND table_name = 'missions';"
)"

if [[ "$existing" == "1" ]]; then
  echo "Workflow schema is already installed"
else
  MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
    -h127.0.0.1 -P3306 -umaixu_app maixu_food \
    < "$PROJECT_DIR/database/init/005_agent_workflow.sql"
  echo "Workflow schema installed"
fi

plan_tool_columns="$(
  MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
    -h127.0.0.1 -P3306 -umaixu_app maixu_food -N \
    -e "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = 'maixu_food' AND table_name = 'mission_plan_steps' AND column_name IN ('tool_name', 'tool_input');"
)"

if [[ "$plan_tool_columns" == "2" ]]; then
  echo "Plan tool contract is already installed"
else
  MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
    -h127.0.0.1 -P3306 -umaixu_app maixu_food \
    < "$PROJECT_DIR/database/init/006_plan_tool_contract.sql"
  echo "Plan tool contract installed"
fi

conversation_tables="$(
  MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
    -h127.0.0.1 -P3306 -umaixu_app maixu_food -N \
    -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'maixu_food' AND table_name IN ('conversation_sessions', 'conversation_messages');"
)"

if [[ "$conversation_tables" == "2" ]]; then
  echo "Conversation memory schema is already installed"
else
  MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
    -h127.0.0.1 -P3306 -umaixu_app maixu_food \
    < "$PROJECT_DIR/database/init/007_conversation_memory.sql"
  echo "Conversation memory schema installed"
fi

monitoring_columns="$(
  MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
    -h127.0.0.1 -P3306 -umaixu_app maixu_food -N \
    -e "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = 'maixu_food' AND table_name = 'agent_runs' AND column_name IN ('model_call_count', 'model_latency_ms');"
)"
monitoring_tables="$(
  MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
    -h127.0.0.1 -P3306 -umaixu_app maixu_food -N \
    -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'maixu_food' AND table_name = 'monitoring_jobs';"
)"

if [[ "$monitoring_columns" == "2" && "$monitoring_tables" == "1" ]]; then
  echo "Monitoring and usage schema is already installed"
else
  MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
    -h127.0.0.1 -P3306 -umaixu_app maixu_food \
    < "$PROJECT_DIR/database/init/008_monitoring_and_usage.sql"
  echo "Monitoring and usage schema installed"
fi

incremental_monitoring_columns="$(
  MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
    -h127.0.0.1 -P3306 -umaixu_app maixu_food -N \
    -e "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = 'maixu_food' AND table_name = 'monitoring_jobs' AND column_name IN ('last_anomaly_fingerprint', 'last_anomaly_count', 'consecutive_skips');"
)"
incremental_monitoring_tables="$(
  MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
    -h127.0.0.1 -P3306 -umaixu_app maixu_food -N \
    -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'maixu_food' AND table_name = 'monitoring_runs';"
)"

if [[ "$incremental_monitoring_columns" == "3" && "$incremental_monitoring_tables" == "1" ]]; then
  echo "Incremental monitoring schema is already installed"
else
  MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
    -h127.0.0.1 -P3306 -umaixu_app maixu_food \
    < "$PROJECT_DIR/database/init/009_incremental_monitoring.sql"
  echo "Incremental monitoring schema installed"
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
  installed="$({
    MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
      -h127.0.0.1 -P3306 -umaixu_app maixu_food -N \
      -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'maixu_food' AND FIND_IN_SET(table_name, '$table_csv');"
  })"
  if [[ "$installed" == "$expected" ]]; then
    echo "$file is already installed"
  else
    MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
      -h127.0.0.1 -P3306 -umaixu_app maixu_food \
      < "$PROJECT_DIR/database/init/$file"
    echo "$file installed"
  fi
done

MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
  -h127.0.0.1 -P3306 -umaixu_app maixu_food \
  < "$PROJECT_DIR/database/checks/workflow_schema_test.sql"
