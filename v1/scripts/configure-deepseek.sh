#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$PROJECT_DIR/.env"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE. Create it from .env.example first." >&2
  exit 1
fi

read -r -s -p "DeepSeek API key: " api_key
echo
if [[ -z "$api_key" ]]; then
  echo "API key cannot be empty" >&2
  exit 1
fi

umask 077
temp_file="$(mktemp "$PROJECT_DIR/.env.deepseek.XXXXXX")"
trap 'rm -f "$temp_file"' EXIT

awk '!/^(AGENT_PROVIDER|LLM_BASE_URL|LLM_API_KEY|LLM_MODEL)=/' \
  "$ENV_FILE" > "$temp_file"
{
  printf '\nAGENT_PROVIDER=deepseek\n'
  printf 'LLM_BASE_URL=https://api.deepseek.com\n'
  printf 'LLM_API_KEY=%s\n' "$api_key"
  printf 'LLM_MODEL=deepseek-flash\n'
} >> "$temp_file"

mv "$temp_file" "$ENV_FILE"
trap - EXIT
chmod 600 "$ENV_FILE"
echo "DeepSeek configured in $ENV_FILE"
