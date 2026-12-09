#!/usr/bin/env bash
# Every check a change must pass, the same here and in CI (.github/workflows/ci.yml).
set -euo pipefail
cd "$(dirname "$0")/.."
uv sync --locked
uvx ruff check src tests
uvx ruff format --check src tests
uv run pytest -q
cd web
npm ci --no-audit --no-fund
npx tsc -b
npm run lint
npm test
