#!/usr/bin/env bash
# One real call to the Z.AI Anthropic-compatible endpoint to confirm the model id
# is accepted. Prints only the requested id, HTTP status, the model id the API
# reports, and a short text sample. Never prints the key or request headers.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${ZAI_API_KEY:?ZAI_API_KEY is not set}"
MODEL="${ZAI_MODEL:-$(bash scripts/zai-model-id.sh)}"
BASE_URL="${ZAI_BASE_URL:-https://api.z.ai/api/anthropic}"
BODY_FILE="$(mktemp)"
trap 'rm -f "$BODY_FILE"' EXIT

PAYLOAD="$(MODEL="$MODEL" node -e 'process.stdout.write(JSON.stringify({model: process.env.MODEL, max_tokens: 64, messages: [{role: "user", content: "Reply with the single word: ready"}]}))')"
STATUS="$(curl -sS -o "$BODY_FILE" -w '%{http_code}' --max-time 90 \
  -H "x-api-key: ${ZAI_API_KEY}" \
  -H "anthropic-version: 2023-06-01" \
  -H "content-type: application/json" \
  --data "$PAYLOAD" "${BASE_URL%/}/v1/messages")"

echo "requested model: ${MODEL}"
echo "http status: ${STATUS}"
BODY_FILE="$BODY_FILE" node -e '
const fs = require("fs");
let body = {};
try { body = JSON.parse(fs.readFileSync(process.env.BODY_FILE, "utf8")); } catch {}
const text = Array.isArray(body.content) ? body.content.map((b) => b.text || "").join("").trim() : "";
console.log("returned model: " + (body.model ?? "(none)"));
if (body.error) console.log("provider error: " + String(body.error.code ?? body.error.type ?? "") + " " + String(body.error.message ?? "").slice(0, 200));
console.log("answer sample: " + JSON.stringify(text.slice(0, 60)));
'
if [ "$STATUS" != "200" ]; then
  echo "RESULT: FAILURE"
  exit 1
fi
echo "RESULT: SUCCESS"
