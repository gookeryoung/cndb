"""依赖漏洞审计（本地复跑与 CI 同口径）.

为什么是脚本而不是只写进 CI：`.github/workflows/ci.yml` 里的内联 bash 只有推上去才能验证，
本地想复查「我这次抬依赖有没有引入新公告」得自己拼 `uv export` + `pip-audit` 参数。
这里把两条命令固定下来，CI 与本地共用同一份白名单与同一套判据。

判据 = **不新增**（见 `.github/dependency-audit-ignore.txt`）：

- 白名单外的任何公告 → 退出码 1（新增漏洞必须处理，或写明理由后加入白名单）；
- 白名单内的公告 → 忽略，并在输出里统计「忽略 N 条」；
- 白名单里**已不再出现**的 ID → 只提示（提醒删除过期条目，不阻断）。

实现要点：**不把白名单传给 pip-audit**，而是取全量公告后自行过滤。原因有两条：
1. `--ignore-vuln` 必须每个 ID 一个 flag（逗号拼接会被当成单个无效 ID，白名单静默失效）；
2. 传了 ignore 后被忽略的公告不再出现在输出里，无法判断「白名单条目是否已过期」。
全量取回再比对，一次网络请求同时得到「新增」与「过期」。

用法::

    uv run python scripts/audit_deps.py              # 审计
    uv run python scripts/audit_deps.py --json       # 机器可读输出（含新增 / 过期明细）
"""

from __future__ import annotations

import argparse
import contextlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IGNORE_FILE = ROOT / ".github" / "dependency-audit-ignore.txt"


def load_ignore_ids(path: Path) -> list[str]:
    """读取白名单（一行一个 ID，`#` 注释 / 空行跳过）."""
    if not path.exists():
        return []
    ids: list[str] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        token = line.strip()
        if not token or token.startswith("#"):
            continue
        ids.append(token)
    return ids


def _run(cmd: list[str], *, cwd: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, check=False)


def export_requirements(target: Path) -> None:
    """按锁文件导出 requirements（与 CI 同一条命令）."""
    proc = _run(
        [
            "uv",
            "export",
            "--frozen",
            "--no-emit-project",
            "--no-hashes",
            "--format",
            "requirements-txt",
        ],
        cwd=ROOT,
    )
    if proc.returncode != 0:
        print(proc.stderr or proc.stdout, file=sys.stderr)
        raise SystemExit("uv export 失败：请先 `uv lock` 让锁文件与 pyproject 一致")
    target.write_text(proc.stdout, encoding="utf-8")


def audit(requirements: Path) -> dict[str, object]:
    """调用 pip-audit 取**全量**公告（uvx 运行，不污染项目依赖）；过滤在本地做."""
    args: list[str] = [
        "uvx",
        "--from",
        "pip-audit",
        "pip-audit",
        "--requirement",
        str(requirements),
        "--progress-spinner",
        "off",
        "--format",
        "json",
    ]
    proc = _run(args, cwd=ROOT)
    raw = proc.stdout or ""
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        print(raw or proc.stderr, file=sys.stderr)
        raise SystemExit("pip-audit 输出无法解析（多为网络 / 索引失败，请重试）") from exc
    return payload


def summarize(payload: dict[str, object], ignore_ids: list[str]) -> dict[str, object]:
    """整理成 {new, ignored_count, ignored, stale}.

    - ``new``：白名单外的公告（必须为 0 才通过）；
    - ``ignored``：命中白名单的公告；
    - ``stale``：白名单里已不再出现的 ID（提示删除，不阻断）。
    """
    allowed = set(ignore_ids)
    new: list[dict[str, str]] = []
    ignored: list[dict[str, str]] = []
    seen: set[str] = set()
    for dep in payload.get("dependencies", []):  # type: ignore[union-attr]
        for vuln in dep.get("vulns") or []:
            vid = str(vuln["id"])
            seen.add(vid)
            item = {
                "package": str(dep["name"]),
                "version": str(dep["version"]),
                "id": vid,
                "fix": ", ".join(vuln.get("fix_versions") or []) or "无",
            }
            (ignored if vid in allowed else new).append(item)
    stale = sorted(allowed - seen)
    return {
        "new": new,
        "ignored": ignored,
        "ignored_count": len(ignored),
        "stale": stale,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="依赖漏洞审计（新增即失败）")
    parser.add_argument("--json", action="store_true", help="输出机器可读结果")
    args = parser.parse_args(argv)

    # Windows 控制台默认 cp936：中文输出会抛 UnicodeEncodeError（同 0.5.12 的打包脚本坑）
    for stream in (sys.stdout, sys.stderr):
        with contextlib.suppress(AttributeError, OSError):
            stream.reconfigure(encoding="utf-8")  # type: ignore[union-attr]

    ignore_ids = load_ignore_ids(IGNORE_FILE)
    with tempfile.TemporaryDirectory() as tmp:
        requirements = Path(tmp) / "requirements-locked.txt"
        export_requirements(requirements)
        payload = audit(requirements)

    result = summarize(payload, ignore_ids)
    new = result["new"]
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        if new:
            print(f"发现 {len(new)} 条**新增**漏洞公告：")
            for item in new:  # type: ignore[union-attr]
                print(f"  {item['package']} {item['version']}  {item['id']}  修复版本: {item['fix']}")
            print("\n处理方式：升级该依赖；若暂时无法升级，把 ID 与理由写入 .github/dependency-audit-ignore.txt")
        else:
            print(
                f"依赖审计通过：无新增公告（{result['ignored_count']} 条命中白名单，共 {len(ignore_ids)} 条白名单条目）"
            )
        if result["stale"]:
            print(f"\n提示：白名单里 {len(result['stale'])} 条已不再出现，建议删除：{', '.join(result['stale'][:10])}")

    return 1 if new else 0


if __name__ == "__main__":
    sys.exit(main())
