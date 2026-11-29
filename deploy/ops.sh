#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════
# cndb 运维统一入口（需求 0205）—— 常驻调度的 cron 包装
#
# 合并了原 deploy/sync.sh 与 deploy/pipeline.sh：两者只差一行子命令，
# 统一为 `cndb ops tick --task <name>`。
#
# 安装（宿主机 crontab -e）：
#   * * * * *     /opt/cndb/deploy/ops.sh tick --task datasource.sync,pipeline.tick
#   */5 * * * *   /opt/cndb/deploy/ops.sh tick --task workspaces.links
#   17 3 * * *    /opt/cndb/deploy/ops.sh all --apply --yes     # 每日维护（会真删，先 dry-run 观察一周）
#
# 手动执行：
#   ./deploy/ops.sh tick                    # 全部 tick 任务
#   ./deploy/ops.sh tick datasource.sync    # 只跑一个
#   ./deploy/ops.sh all                     # 一键维护（clean 保持 dry-run）
#   ./deploy/ops.sh check --fail-on issues  # 只体检，发现问题非 0 退出（适合告警）
#
# 单飞语义仍在 DB 层（租约 / 分钟槽水位），多副本、多 cron 同时跑也只有一个执行者。
# ═══════════════════════════════════════════════════════════════════
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "$ROOT_DIR"

ENV_FILE="${ENV_FILE:-.env}"
COMPOSE_FILE="docker-compose.prod.yml"

log() { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }

dc() { docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }

STAGE="${1:-tick}"
shift || true

# 容器未运行 → 本轮无事可做（不打告警：部署窗口里容器短暂缺席属正常）
if ! docker inspect cndb --format '{{.State.Running}}' 2>/dev/null | grep -q true; then
  log "cndb 容器未运行，跳过 ops ${STAGE}"
  exit 0
fi

if ! dc exec -T app cndb ops "${STAGE}" "$@"; then
  log "ops ${STAGE} 存在失败任务（详见容器内 cndb ops ${STAGE} --json）"
  exit 1
fi

log "ops ${STAGE} 完成"
