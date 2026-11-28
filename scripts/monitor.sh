#!/usr/bin/env bash
# 轻量监控：只依赖服务器现有 docker / systemd / curl / df / /proc，不引入 Prometheus。
# 检查应用健康、数据库 readiness、Cloudflare Tunnel、公网 HTTPS 正文、磁盘、内存、
# 备份新鲜度与 Docker 日志轮转配置；结果写 state/monitor-status.json 并输出摘要。
set -Eeuo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

PUBLIC_URL="${PUBLIC_URL:-https://blog.synapseai.dpdns.org}"
APP_HEALTH_URL="${APP_HEALTH_URL:-http://127.0.0.1:8000/api/healthz}"
APP_READY_URL="${APP_READY_URL:-}"
DISK_MAX_PERCENT="${DISK_MAX_PERCENT:-85}"
MEM_MAX_PERCENT="${MEM_MAX_PERCENT:-90}"
BACKUP_MAX_AGE_HOURS="${BACKUP_MAX_AGE_HOURS:-36}"
BACKUP_ATTEMPT_MAX_AGE_HOURS="${BACKUP_ATTEMPT_MAX_AGE_HOURS:-2}"
JOURNAL_MAX_BYTES="${JOURNAL_MAX_BYTES:-1073741824}"
STATUS="${MONITOR_STATUS_FILE:-$STATE_DIR/monitor-status.json}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

declare -a FAILURES=()
declare -a CHECKS=()

check() { # $1=name $2=ok(0/1) $3=detail
  local name="$1" ok="$2" detail
  detail="$(printf '%s' "$3" | tr '\n' ' ')"
  CHECKS+=("$(CHECK_NAME="$name" CHECK_OK="$ok" CHECK_DETAIL="$detail" python3 -c 'import json,os; print(json.dumps({"name":os.environ["CHECK_NAME"],"ok":os.environ["CHECK_OK"]=="0","detail":os.environ["CHECK_DETAIL"]}, ensure_ascii=False))')")
  if [ "$ok" != 0 ]; then FAILURES+=("$name: $detail"); fi
  printf '%-24s %s  %s\n' "$name" "$([ "$ok" = 0 ] && echo OK || echo FAIL)" "$detail"
}

# 1. 应用健康：必须检查响应正文，不能只看 HTTP 200。
code="$(curl --noproxy '*' -sS --max-time 10 -o "$TMP/health.json" -w '%{http_code}' "$APP_HEALTH_URL" || true)"
body="$(cat "$TMP/health.json" 2>/dev/null || true)"
if [ "$code" = "200" ] && printf '%s' "$body" | grep -q '"status":"ok"'; then
  check app_health 0 "HTTP 200, body status=ok"
else
  check app_health 1 "HTTP $code, body=$(printf '%s' "$body" | head -c 120)"
fi

# 2. 数据库 readiness：容器内直连，真实查询 + schema 就绪。
if [ -n "$APP_READY_URL" ]; then
  ready="$(curl --noproxy '*' -sS --max-time 10 "$APP_READY_URL" 2>/dev/null || true)"
else
  ready="$(compose exec -T app wget -q -O- http://127.0.0.1:3000/api/readyz 2>/dev/null || true)"
fi
if printf '%s' "$ready" | grep -q '"status":"ready"' && printf '%s' "$ready" | grep -q '"database":{"ok":true'; then
  check database_readiness 0 "ready, database.ok=true"
else
  check database_readiness 1 "body=$(printf '%s' "$ready" | head -c 160)"
fi

# 3. Cloudflare Tunnel systemd 状态。
if systemctl is-active --quiet cloudflared; then
  restarts="$(systemctl show cloudflared -p NRestarts --value 2>/dev/null || echo unknown)"
  check cloudflared 0 "active, NRestarts=$restarts"
else
  check cloudflared 1 "systemctl is-active cloudflared != active"
fi

# 4. 公网 HTTPS：完整响应正文 + 关键公开路由，不能只看状态码。
code="$(curl --noproxy '*' -sS --max-time 20 -o "$TMP/public.html" -w '%{http_code}' "$PUBLIC_URL/" || true)"
body="$(cat "$TMP/public.html" 2>/dev/null || true)"
if [ "$code" = "200" ] && printf '%s' "$body" | grep -q 'SynapseAI'; then
  check public_https 0 "HTTP 200, body contains SynapseAI"
else
  check public_https 1 "HTTP $code, body=$(printf '%s' "$body" | head -c 120)"
fi
rss_code="$(curl --noproxy '*' -sS --max-time 20 -o "$TMP/feed.xml" -w '%{http_code}' "$PUBLIC_URL/rss.xml" || true)"
if [ "$rss_code" = "200" ] && grep -q '<rss version="2.0"' "$TMP/feed.xml" 2>/dev/null; then
  check public_rss 0 "HTTP 200, valid RSS root"
else
  check public_rss 1 "HTTP $rss_code or invalid RSS body"
fi

# 5. 磁盘使用率。
disk_used="$(df -P / | awk 'NR==2 {gsub("%","",$5); print $5}')"
if [ "${disk_used:-100}" -lt "$DISK_MAX_PERCENT" ]; then
  check disk 0 "root usage ${disk_used}% (< ${DISK_MAX_PERCENT}%)"
else
  check disk 1 "root usage ${disk_used}% (>= ${DISK_MAX_PERCENT}%)"
fi

# 6. 内存使用率（MemAvailable / MemTotal）。
mem="$(awk '/MemTotal:/{t=$2} /MemAvailable:/{a=$2} END{if(t>0) printf "%.0f", (t-a)*100/t; else print 100}' /proc/meminfo)"
if [ "${mem:-100}" -lt "$MEM_MAX_PERCENT" ]; then
  check memory 0 "used ${mem}% (< ${MEM_MAX_PERCENT}%)"
else
  check memory 1 "used ${mem}% (>= ${MEM_MAX_PERCENT}%)"
fi

# 7. 备份新鲜度与最近失败。
backup_status="${BACKUP_ROOT:-backups}/status.json"
python3 - "$backup_status" "$BACKUP_MAX_AGE_HOURS" "$BACKUP_ATTEMPT_MAX_AGE_HOURS" > "$TMP/backup.txt" <<'PY' || true
import datetime, json, os, subprocess, sys
path, max_age, attempt_max_age = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
try:
    data = json.load(open(path, encoding="utf-8"))
except Exception as e:
    print(f"1|missing or unreadable: {e}")
    raise SystemExit(0)
# 进程被 SIGKILL 或磁盘写满导致 failure 状态无法落盘时，attempt 心跳会残留；
# 超过 attempt 最大时长仍为 running，视为失败，不能静默通过。
attempt = data.get("lastAttemptAt")
if data.get("inProgress"):
    if not attempt:
        print("1|backup attempt running without timestamp")
        raise SystemExit(0)
    try:
        started = datetime.datetime.fromisoformat(str(attempt).replace("Z", "+00:00"))
    except Exception:
        print(f"1|invalid lastAttemptAt: {attempt}")
        raise SystemExit(0)
    attempt_age = (datetime.datetime.now(datetime.timezone.utc) - started).total_seconds() / 3600
    if attempt_age > attempt_max_age:
        print(f"1|last attempt still running/stale {attempt_age:.1f}h ago (> {attempt_max_age:.0f}h)")
    else:
        print(f"0|backup running, attempt {attempt_age:.1f}h ago")
    raise SystemExit(0)
last = data.get("lastSuccessAt")
if not last:
    print("1|no successful backup recorded")
    raise SystemExit(0)
last_path = str(data.get("lastSuccessPath") or "")
if not last_path or not os.path.isdir(last_path):
    print(f"1|last successful backup path missing: {last_path or '<empty>'}")
    raise SystemExit(0)
if not os.path.isfile(os.path.join(last_path, "db.dump")) or not os.path.isfile(os.path.join(last_path, "SHA256SUMS")):
    print(f"1|last successful backup incomplete: {last_path}")
    raise SystemExit(0)
try:
    check = subprocess.run(["sha256sum", "-c", "SHA256SUMS"], cwd=last_path, capture_output=True, text=True, timeout=30)
except Exception as e:
    print(f"1|last successful backup checksum failed: {e}")
    raise SystemExit(0)
if check.returncode != 0:
    print(f"1|last successful backup checksum failed: {last_path}")
    raise SystemExit(0)
try:
    when = datetime.datetime.fromisoformat(last.replace("Z", "+00:00"))
except Exception:
    print(f"1|invalid lastSuccessAt: {last}")
    raise SystemExit(0)
age = (datetime.datetime.now(datetime.timezone.utc) - when).total_seconds() / 3600
err = data.get("lastError")
last_failure = data.get("lastFailureAt")
failure_is_newer = bool(err and last_failure and str(last_failure) > str(last))
if failure_is_newer:
    print(f"1|last failure {last_failure}: {err}")
elif age > max_age:
    print(f"1|last success {age:.1f}h ago (> {max_age:.0f}h)")
else:
    print(f"0|last success {age:.1f}h ago")
PY
IFS='|' read -r backup_ok backup_detail < "$TMP/backup.txt"
check backup "${backup_ok:-1}" "${backup_detail:-unknown}"

# 8. Docker json-file 轮转配置 + journal 磁盘占用。
if grep -q 'max-size: "10m"' compose.prod.yaml && grep -q 'max-file: "3"' compose.prod.yaml; then
  check docker_log_rotation 0 "json-file max-size=10m max-file=3"
else
  check docker_log_rotation 1 "compose.prod.yaml 缺少 json-file 轮转配置"
fi
journal_num="$(journalctl --disk-usage --no-pager 2>/dev/null | grep -oE '[0-9.]+ ?[KMGT]B?' | head -n1 || true)"
# 简化：把 systemd 人类可读单位换算为字节；无法解析时只记录不判失败。
journal_bytes_calc="$(JOURNAL_NUM="$journal_num" python3 -c '
import os, re
m = re.match(r"^([0-9.]+)\s*([KMGT])?B?$", os.environ.get("JOURNAL_NUM", ""))
if not m:
    print("")
else:
    n = float(m.group(1)); unit = (m.group(2) or "B")
    print(int(n * {"B":1, "K":1024, "M":1024**2, "G":1024**3, "T":1024**4}[unit]))
' 2>/dev/null || true)"
if [ -n "$journal_bytes_calc" ]; then
  if [ "$journal_bytes_calc" -lt "$JOURNAL_MAX_BYTES" ]; then
    check journal_disk 0 "journal usage $journal_num (< ${JOURNAL_MAX_BYTES} bytes)"
  else
    check journal_disk 1 "journal usage $journal_num (>= ${JOURNAL_MAX_BYTES} bytes)"
  fi
else
  check journal_disk 0 "journalctl --disk-usage unavailable; skipped"
fi

mkdir -p "$(dirname "$STATUS")"
tmp_status="$(mktemp "$(dirname "$STATUS")/.monitor.XXXXXX")"
FAILURES_JSON="$(printf '%s\n' "${FAILURES[@]:-}" | python3 -c 'import json,sys; print(json.dumps([x.strip() for x in sys.stdin if x.strip()], ensure_ascii=False))')" \
CHECKS_JSON="$(printf '%s\n' "${CHECKS[@]:-}" | python3 -c 'import json,sys; print("["+",".join(x.strip() for x in sys.stdin if x.strip())+"]")')" \
python3 > "$tmp_status" <<'PY'
import datetime, json, os
status = "error" if os.environ["FAILURES_JSON"] not in ("[]", "") else "ok"
data = {
    "status": status,
    "checkedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "checks": json.loads(os.environ["CHECKS_JSON"]),
    "failures": json.loads(os.environ["FAILURES_JSON"]),
}
print(json.dumps(data, indent=2, ensure_ascii=False))
PY
chmod 600 "$tmp_status"
mv "$tmp_status" "$STATUS"
chmod 600 "$STATUS"

if [ "${#FAILURES[@]}" -gt 0 ]; then
  echo "监控失败 ${#FAILURES[@]} 项：" >&2
  printf ' - %s\n' "${FAILURES[@]}" >&2
  exit 1
fi
echo "监控通过：${#CHECKS[@]} 项检查"
