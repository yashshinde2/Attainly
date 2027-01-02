#!/usr/bin/env bash
# First-time Ubuntu 24.04 LTS bootstrap helper for Attainly.
# Does NOT silently install privileged packages or overwrite existing configs.
set -euo pipefail

echo "=== Attainly Ubuntu 24.04 LTS Prerequisite Check ==="

missing=()
for cmd in git curl node pnpm python3 psql; do
  if command -v "$cmd" >/dev/null 2>&1; then
    echo "[PASS] $cmd: $(command -v "$cmd")"
  else
    echo "[MISSING] $cmd"
    missing+=("$cmd")
  fi
done

if [ "${#missing[@]}" -gt 0 ]; then
  echo ""
  echo "Install missing Ubuntu prerequisites manually (requires sudo):"
  echo "  sudo apt update && sudo apt install -y git curl build-essential cmake python3-venv python3-pip postgresql-17"
  echo "  # Node.js 24.x via NodeSource or nvm, then:"
  echo "  corepack enable && corepack prepare pnpm@12.10.0 --activate"
  exit 1
fi

echo ""
echo "Prerequisites look ready. Next commands:"
echo "  pnpm setup:local"
echo "  pnpm doctor:local"
echo "  pnpm models:verify"
echo "  pnpm dev:ai"
