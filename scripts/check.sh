#!/usr/bin/env bash
# Every check a change must pass, the same here and in CI (.github/workflows/ci.yml).
set -euo pipefail
cd "$(dirname "$0")/.."
uv sync --locked
uv run ruff check src tests
uv run ruff format --check src tests
uv run vulture
uv run pytest -q
cd web
npm ci --no-audit --no-fund
npx tsc -b
npm run lint
npm run knip
npm test
