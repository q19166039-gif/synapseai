#!/usr/bin/env bash
# 发布脚本版本/哈希门禁。
#
# 用途：生产部署前确认 /opt/synapseai/scripts 下的部署代码与 release manifest
# 指向的提交完全一致，防止“镜像已升级、部署脚本仍是旧版”的漂移。
# 只读校验，不修改任何部署文件或状态。
set -euo pipefail
cd "$(dirname "$0")/.."

MANIFEST="${1:-${MANIFEST:-}}"
if [ -z "$MANIFEST" ]; then
  echo "[deploy-gate] 错误: 缺少 release manifest" >&2
  exit 2
fi
if [ ! -r "$MANIFEST" ]; then
  echo "[deploy-gate] 错误: release manifest 不可读: $MANIFEST" >&2
  exit 2
fi

python3 - "$MANIFEST" <<'PY'
import hashlib
import json
import os
import sys

manifest_path = sys.argv[1]
required = [
    "scripts/deploy.sh",
    "scripts/lib.sh",
    "scripts/check-deploy-scripts.sh",
    "scripts/assert-db-roles.sh",
    "scripts/db-bootstrap-roles.sh",
    "scripts/backup.sh",
    "scripts/rollback.sh",
    "scripts/recover.sh",
    "scripts/restore.sh",
    "scripts/monitor.sh",
]

with open(manifest_path, "r", encoding="utf-8") as fh:
    manifest = json.load(fh)

errors = []
commit = manifest.get("commit")
version = manifest.get("deployScriptsVersion")
scripts = manifest.get("deployScriptsSha256")
if not commit:
    errors.append("发布清单缺少 commit")
if version != commit:
    errors.append(f"deployScriptsVersion 与 commit 不一致: {version!r} != {commit!r}")
if not isinstance(scripts, dict):
    errors.append("发布清单缺少 deployScriptsSha256 对象")
else:
    missing = sorted(set(required) - set(scripts))
    if missing:
        errors.append("deployScriptsSha256 缺少条目: " + ", ".join(missing))
    for rel in required:
        expected = scripts.get(rel)
        path = rel
        if not os.path.isfile(path):
            errors.append(f"部署副本缺少脚本: {rel}")
            continue
        actual = hashlib.sha256(open(path, "rb").read()).hexdigest()
        if expected != actual:
            errors.append(f"部署脚本哈希漂移: {rel} manifest={expected} actual={actual}")

if errors:
    for item in errors:
        print(f"[deploy-gate] 失败: {item}", file=sys.stderr)
    sys.exit(1)

print(f"[deploy-gate] PASS: {len(required)} 个部署脚本与 manifest {commit} 一致")
PY
