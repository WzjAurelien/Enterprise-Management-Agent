#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
MYSQL="$(brew --prefix mysql@8.4)/bin/mysql"

set -a
source "$PROJECT_DIR/.env"
set +a

MYSQL_PWD="$MYSQL_APP_PASSWORD" "$MYSQL" \
  -h127.0.0.1 -P3306 -umaixu_app maixu_food \
  < "$PROJECT_DIR/database/checks/smoke_test.sql"

MYSQL_PWD="$MYSQL_AGENT_PASSWORD" "$MYSQL" \
  -h127.0.0.1 -P3306 -umaixu_agent_readonly maixu_food \
  -N -e "SELECT CONCAT('readonly_select_count=', COUNT(*)) FROM agent_sales_order_lines;"

error_file="$(mktemp)"
trap 'rm -f "$error_file"' EXIT

if MYSQL_PWD="$MYSQL_AGENT_PASSWORD" "$MYSQL" \
  -h127.0.0.1 -P3306 -umaixu_agent_readonly maixu_food \
  -e "INSERT INTO system_settings(setting_key, setting_value) VALUES ('readonly_probe', 'must_fail');" \
  2>"$error_file"; then
  echo "readonly_write_check=FAILED" >&2
  exit 1
fi

if grep -q "INSERT command denied" "$error_file"; then
  echo "readonly_write_check=BLOCKED_AS_EXPECTED"
else
  sed -n '1,3p' "$error_file" >&2
  exit 1
fi
