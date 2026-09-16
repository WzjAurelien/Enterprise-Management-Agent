#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$PROJECT_DIR/.env"
MYSQL_PREFIX="$(brew --prefix mysql@8.4)"
MYSQLD="$MYSQL_PREFIX/bin/mysqld"
MYSQLADMIN="$MYSQL_PREFIX/bin/mysqladmin"
DATA_DIR="$PROJECT_DIR/mysql-data"
SOCKET_FILE="$PROJECT_DIR/mysql.sock"
PID_FILE="$PROJECT_DIR/mysql.pid"
ERROR_LOG="$PROJECT_DIR/mysql-error.log"
PORT="3306"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE. Copy .env.example to .env and set local passwords." >&2
  exit 1
fi

set -a
source "$ENV_FILE"
set +a

is_running() {
  "$MYSQLADMIN" --protocol=socket --socket="$SOCKET_FILE" \
    -uroot -p"$MYSQL_ROOT_PASSWORD" ping --silent >/dev/null 2>&1 || \
  "$MYSQLADMIN" --protocol=tcp --host=127.0.0.1 --port="$PORT" \
    -uroot -p"$MYSQL_ROOT_PASSWORD" ping --silent >/dev/null 2>&1
}

start_mysql() {
  if is_running; then
    echo "MySQL is already running on 127.0.0.1:$PORT"
    return
  fi

  if [[ ! -f "$DATA_DIR/mysql.ibd" ]]; then
    echo "Database is not initialized. Run: ./scripts/bootstrap-local.sh" >&2
    exit 1
  fi

  "$MYSQLD" --no-defaults \
    --basedir="$MYSQL_PREFIX" \
    --datadir="$DATA_DIR" \
    --socket="$SOCKET_FILE" \
    --port="$PORT" \
    --bind-address=127.0.0.1 \
    --pid-file="$PID_FILE" \
    --log-error="$ERROR_LOG" \
    --character-set-server=utf8mb4 \
    --collation-server=utf8mb4_0900_ai_ci \
    --default-time-zone=+08:00 \
    --daemonize

  for _ in {1..30}; do
    if is_running; then
      echo "MySQL started on 127.0.0.1:$PORT"
      return
    fi
    sleep 1
  done

  echo "MySQL did not become ready. Check $ERROR_LOG" >&2
  exit 1
}

case "${1:-status}" in
  start)
    start_mysql
    ;;
  stop)
    if is_running; then
      "$MYSQLADMIN" --protocol=socket --socket="$SOCKET_FILE" \
        -uroot -p"$MYSQL_ROOT_PASSWORD" shutdown 2>/dev/null || \
      "$MYSQLADMIN" --protocol=tcp --host=127.0.0.1 --port="$PORT" \
        -uroot -p"$MYSQL_ROOT_PASSWORD" shutdown
      echo "MySQL stopped"
    else
      echo "MySQL is not running"
    fi
    ;;
  restart)
    "$0" stop
    "$0" start
    ;;
  status)
    if is_running; then
      echo "MySQL is running on 127.0.0.1:$PORT"
    else
      echo "MySQL is not running"
      exit 1
    fi
    ;;
  *)
    echo "Usage: $0 {start|stop|restart|status}" >&2
    exit 2
    ;;
esac
