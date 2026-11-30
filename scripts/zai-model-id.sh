#!/usr/bin/env bash
# Print the ZaiModel default from infra/cloudformation.yaml (the deployed model id).
set -euo pipefail
cd "$(dirname "$0")/.."
awk '/^  ZaiModel:/{found=1; next} found && /^  [A-Za-z]/{exit} found && /Default:/{print $2; exit}' infra/cloudformation.yaml
