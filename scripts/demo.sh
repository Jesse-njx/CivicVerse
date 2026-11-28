#!/usr/bin/env bash
# One command for judging: same as dev.sh (venv, install, migrate, seed, start API + web),
# plus a reset of the demo workspace so the guided Live demo starts from the seeded state.
set -euo pipefail
RESET_DEMO=1 exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/dev.sh" "$@"
