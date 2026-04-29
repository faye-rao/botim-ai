set -a
source "$(dirname "$0")/.env"
set +a
.venv/bin/python main.py full --run-id eval-$(date +%Y%m%d)
