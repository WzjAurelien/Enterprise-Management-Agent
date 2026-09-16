#!/bin/bash
set -euo pipefail

if [[ -z "${MYSQL_AGENT_PASSWORD:-}" ]]; then
  echo "MYSQL_AGENT_PASSWORD is required" >&2
  exit 1
fi

if [[ "$MYSQL_AGENT_PASSWORD" == *"'"* ]]; then
  echo "MYSQL_AGENT_PASSWORD must not contain a single quote" >&2
  exit 1
fi

mysql --protocol=socket -uroot -p"$MYSQL_ROOT_PASSWORD" <<EOSQL
CREATE USER IF NOT EXISTS 'maixu_agent_readonly'@'%' IDENTIFIED BY '${MYSQL_AGENT_PASSWORD}';
ALTER USER 'maixu_agent_readonly'@'%' IDENTIFIED BY '${MYSQL_AGENT_PASSWORD}';
GRANT SELECT ON maixu_food.* TO 'maixu_agent_readonly'@'%';
FLUSH PRIVILEGES;
EOSQL
