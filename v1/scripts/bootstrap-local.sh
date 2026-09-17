#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$PROJECT_DIR/.env"
MYSQL_PREFIX="$(brew --prefix mysql@8.4)"
MYSQLD="$MYSQL_PREFIX/bin/mysqld"
MYSQL="$MYSQL_PREFIX/bin/mysql"
MYSQLADMIN="$MYSQL_PREFIX/bin/mysqladmin"
DATA_DIR="$PROJECT_DIR/mysql-data"
SOCKET_FILE="$PROJECT_DIR/mysql.sock"
PID_FILE="$PROJECT_DIR/mysql.pid"
ERROR_LOG="$PROJECT_DIR/mysql-error.log"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE. Copy .env.example to .env and set local passwords." >&2
  exit 1
fi

if [[ -e "$DATA_DIR/mysql.ibd" ]]; then
  echo "Database is already initialized at $DATA_DIR" >&2
  exit 1
fi

set -a
source "$ENV_FILE"
set +a

for secret_name in MYSQL_ROOT_PASSWORD MYSQL_APP_PASSWORD MYSQL_AGENT_PASSWORD; do
  secret_value="${!secret_name:-}"
  if [[ -z "$secret_value" || "$secret_value" == *"'"* ]]; then
    echo "$secret_name is missing or contains an unsupported single quote" >&2
    exit 1
  fi
done

mkdir -p "$DATA_DIR"

"$MYSQLD" --no-defaults \
  --initialize-insecure \
  --basedir="$MYSQL_PREFIX" \
  --datadir="$DATA_DIR"

"$MYSQLD" --no-defaults \
  --basedir="$MYSQL_PREFIX" \
  --datadir="$DATA_DIR" \
  --socket="$SOCKET_FILE" \
  --port=3306 \
  --bind-address=127.0.0.1 \
  --pid-file="$PID_FILE" \
  --log-error="$ERROR_LOG" \
  --character-set-server=utf8mb4 \
  --collation-server=utf8mb4_0900_ai_ci \
  --default-time-zone=+08:00 \
  --daemonize

for _ in {1..30}; do
  if "$MYSQLADMIN" --protocol=socket --socket="$SOCKET_FILE" -uroot ping --silent >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! "$MYSQLADMIN" --protocol=socket --socket="$SOCKET_FILE" -uroot ping --silent >/dev/null 2>&1; then
  echo "MySQL did not become ready. Check $ERROR_LOG" >&2
  exit 1
fi

"$MYSQL" --protocol=socket --socket="$SOCKET_FILE" -uroot \
  < "$PROJECT_DIR/database/init/001_schema.sql"
"$MYSQL" --protocol=socket --socket="$SOCKET_FILE" -uroot \
  < "$PROJECT_DIR/database/init/002_seed_data.sql"
"$MYSQL" --protocol=socket --socket="$SOCKET_FILE" -uroot \
  < "$PROJECT_DIR/database/init/003_views.sql"
"$MYSQL" --protocol=socket --socket="$SOCKET_FILE" -uroot \
  < "$PROJECT_DIR/database/init/005_agent_workflow.sql"
"$MYSQL" --protocol=socket --socket="$SOCKET_FILE" -uroot \
  < "$PROJECT_DIR/database/init/006_plan_tool_contract.sql"
"$MYSQL" --protocol=socket --socket="$SOCKET_FILE" -uroot \
  < "$PROJECT_DIR/database/init/007_conversation_memory.sql"
"$MYSQL" --protocol=socket --socket="$SOCKET_FILE" -uroot \
  < "$PROJECT_DIR/database/init/008_monitoring_and_usage.sql"
"$MYSQL" --protocol=socket --socket="$SOCKET_FILE" -uroot \
  < "$PROJECT_DIR/database/init/009_incremental_monitoring.sql"
"$MYSQL" --protocol=socket --socket="$SOCKET_FILE" -uroot \
  < "$PROJECT_DIR/database/init/010_agent_runtime.sql"
"$MYSQL" --protocol=socket --socket="$SOCKET_FILE" -uroot \
  < "$PROJECT_DIR/database/init/011_agent_memory_and_evals.sql"
"$MYSQL" --protocol=socket --socket="$SOCKET_FILE" -uroot \
  < "$PROJECT_DIR/database/init/012_demo_sandbox.sql"

"$MYSQL" --protocol=socket --socket="$SOCKET_FILE" -uroot <<EOSQL
CREATE USER IF NOT EXISTS 'maixu_app'@'%' IDENTIFIED BY '${MYSQL_APP_PASSWORD}';
ALTER USER 'maixu_app'@'%' IDENTIFIED BY '${MYSQL_APP_PASSWORD}';
GRANT ALL PRIVILEGES ON maixu_food.* TO 'maixu_app'@'%';

CREATE USER IF NOT EXISTS 'maixu_agent_readonly'@'%' IDENTIFIED BY '${MYSQL_AGENT_PASSWORD}';
ALTER USER 'maixu_agent_readonly'@'%' IDENTIFIED BY '${MYSQL_AGENT_PASSWORD}';
GRANT SELECT ON maixu_food.* TO 'maixu_agent_readonly'@'%';

ALTER USER 'root'@'localhost' IDENTIFIED BY '${MYSQL_ROOT_PASSWORD}';
FLUSH PRIVILEGES;
EOSQL

echo "MySQL initialized and running on 127.0.0.1:3306"
