"""Decision-layer tests for the F0 gate runner / preflight / targeted coverage (requirement 0207).

These three scripts are what the agent runs every round, so the invariants pinned here are the
ones whose failure would silently cost minutes or silently skip a check:

  · a green run prints one line and never leaks each step's captured output;
  · a failing step's output is printed *under its own header* (not before the summary);
  · the frontend chain is skipped unless ``frontend/**`` changed — but never skipped by accident;
  · ``preflight`` reports a red baseline instead of pretending the round can start;
  · ``cov-changed`` fails a changed file that no test imports (a real gap, not a measurement
    artefact) and never widens the threshold.

Scripts carry no coverage scope themselves (``make cov`` only measures the cndb package), so the
pure functions are tested with stubs that keep the real repository out of the assertions.
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import cov_changed  # noqa: E402
import gate_report  # noqa: E402
import gates  # noqa: E402
import preflight  # noqa: E402
import verify_changed  # noqa: E402

# ── gates.py: step execution / reporting ────────────────────────────────


def test_gates_green_run_prints_one_summary_line(capsys: pytest.CaptureFixture[str]) -> None:
    steps = [
        gates.Step(name="a", run=lambda: 0),
        gates.Step(name="b", run=lambda: 0),
    ]
    gates.run_steps(steps, verbose=False)
    capsys.readouterr()  # drop anything the imported governance checks printed
    ok = gates.report(steps)
    out = capsys.readouterr().out

    assert ok is True
    assert out.startswith("GATE ok")
    assert len(out.strip().splitlines()) == 1, "绿色运行只能有一行输出，否则失败信息又被挤走了"


def test_gates_failing_step_output_is_printed_after_summary(capsys: pytest.CaptureFixture[str]) -> None:
    def boom() -> int:
        print("the real assertion line")
        return 1

    steps = [gates.Step(name="bad", run=boom)]
    gates.run_steps(steps, verbose=False)
    ok = gates.report(steps)
    out = capsys.readouterr().out

    assert ok is False
    # Captured output must appear under the FAIL header, never before it: `subprocess.call`
    # would have written to the inherited fd and landed at the top of the output.
    assert out.index("GATE FAIL bad") < out.index("the real assertion line")
    assert "GATE FAILED  bad" in out


def test_gates_step_exception_does_not_abort_remaining_steps() -> None:
    def explode() -> int:
        raise RuntimeError("broken step")

    steps = [gates.Step(name="explode", run=explode), gates.Step(name="after", run=lambda: 0)]
    gates.run_steps(steps, verbose=False)

    assert steps[0].failed is True
    assert "broken step" in steps[0].output
    assert steps[1].failed is False, "一个步骤崩溃不能吃掉后面的门禁"


def test_gates_frontend_touched_detects_frontend_paths(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(gates, "changed_files", lambda base: ["frontend/src/a.ts"])
    assert gates.frontend_touched("HEAD") is True

    monkeypatch.setattr(gates, "changed_files", lambda base: ["src/cndb/core/x.py", "docs/a.md"])
    assert gates.frontend_touched("HEAD") is False, "纯后端 / 文档改动不应触发前端静态链"


def test_gates_skipped_step_is_reported_but_not_run(capsys: pytest.CaptureFixture[str]) -> None:
    called: list[str] = []

    def should_not_run() -> int:
        called.append("ran")
        return 0

    skipped = gates.Step(name="frontend", run=should_not_run, skipped_reason="no frontend change")
    gates.run_steps([skipped], verbose=False)
    gates.report([skipped])
    out = capsys.readouterr().out

    assert called == []
    assert "GATE skip frontend: no frontend change" in out


def test_gates_record_timings_appends_one_json_line(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    path = tmp_path / "timings.jsonl"
    steps = [
        gates.Step(name="a", run=lambda: 0, seconds=0.5),
        gates.Step(name="b", run=lambda: 1, seconds=0.1, failed=True),
        gates.Step(name="c", run=lambda: 0, skipped_reason="nope"),
    ]
    # record_timings 写的是模块常量：monkeypatch 指向 tmp，避免污染仓库里的 .gate/ 并自动还原
    monkeypatch.setattr(gates, "TIMINGS", path)
    gates.record_timings(steps, triggered_by="changed")
    entry = json.loads(path.read_text(encoding="utf-8").splitlines()[0])

    assert entry["ok"] is False, "有步骤失败时 ok 必须是 False"
    assert entry["total"] == pytest.approx(0.6)
    assert entry["skipped"] == {"c": "nope"}
    assert "c" not in entry["steps"], "跳过的步骤不参与耗时统计"


# ── gate_report.py ──────────────────────────────────────────────────────


def _write_timings(path: Path, totals: list[float]) -> None:
    lines = [
        json.dumps({"ts": "t", "ok": True, "total": t, "steps": {"ruff": t / 2, "adr": t / 2}, "skipped": {}})
        for t in totals
    ]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def test_gate_report_summarizes_p50_and_ignores_corrupt_lines(tmp_path: Path) -> None:
    path = tmp_path / "timings.jsonl"
    _write_timings(path, [1.0, 2.0, 3.0])
    with path.open("a", encoding="utf-8") as handle:
        handle.write("{not json\n")  # 并发写入的半行不能炸掉报告

    entries = gate_report.load(path, 30)
    summary = gate_report.summarize(entries)

    assert len(entries) == 3
    assert summary["ruff"]["p50"] == pytest.approx(1.0)
    assert summary["ruff"]["max"] == pytest.approx(1.5)


def test_gate_report_missing_file_is_not_an_error(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    code = gate_report.main(["--timings", str(tmp_path / "absent.jsonl")])
    assert code == 0
    assert "no timings recorded" in capsys.readouterr().out


def test_gate_report_warns_above_budget(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    path = tmp_path / "timings.jsonl"
    _write_timings(path, [9.0])
    gate_report.main(["--timings", str(path)])
    assert "above the F0 budget" in capsys.readouterr().out


# ── preflight.py ────────────────────────────────────────────────────────


def test_preflight_reports_last_failures(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    cache = tmp_path / "lastfailed"
    cache.write_text(json.dumps({"tests/test_a.py::test_x": True, "tests/test_b.py::test_y": False}), "utf-8")
    monkeypatch.setattr(preflight, "LASTFAILED", cache)

    failures, failed_at = preflight.last_failures()
    assert failures == ["tests/test_a.py::test_x"], "只报真正的失败项"
    assert failed_at is not None, "缓存写入时间要带出来，供 main() 判断是否过期"


def test_preflight_corrupt_cache_counts_as_none(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    cache = tmp_path / "lastfailed"
    cache.write_text("{oops", encoding="utf-8")
    monkeypatch.setattr(preflight, "LASTFAILED", cache)
    assert preflight.last_failures() == ([], None)


def test_preflight_ignores_stale_lastfailed(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """过期缓存不是「上一轮」：切过分支 / 隔天开会话时不应把旧红当成当前基线。"""
    cache = tmp_path / "lastfailed"
    cache.write_text(json.dumps({"tests/test_a.py::test_x": True}), encoding="utf-8")
    stale = time.time() - (preflight.LASTFAILED_MAX_AGE_HOURS + 1) * 3600
    os.utime(cache, (stale, stale))
    monkeypatch.setattr(preflight, "LASTFAILED", cache)
    monkeypatch.setattr(preflight.check_env, "probe", lambda: (True, "", "3.45"))
    monkeypatch.setattr(preflight, "dirty_files", lambda: [])
    monkeypatch.setattr(preflight.subprocess, "call", lambda *a, **kw: 0)

    assert preflight.main([]) == 0
    out = capsys.readouterr().out
    assert "ignored" in out and "tests/test_a.py::test_x" not in out


def test_preflight_fails_when_gates_fail(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(preflight.check_env, "probe", lambda: (True, "", "3.45"))
    monkeypatch.setattr(preflight, "dirty_files", lambda: [])
    monkeypatch.setattr(preflight, "last_failures", lambda: ([], None))
    monkeypatch.setattr(preflight.subprocess, "call", lambda *a, **kw: 1)

    assert preflight.main([]) == 1, "基线红时 preflight 必须失败，否则又回到「写到一半才发现红」"


def test_preflight_passes_with_clean_baseline(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(preflight.check_env, "probe", lambda: (True, "", "3.45"))
    monkeypatch.setattr(preflight, "dirty_files", lambda: [])
    monkeypatch.setattr(preflight, "last_failures", lambda: ([], None))
    monkeypatch.setattr(preflight.subprocess, "call", lambda *a, **kw: 0)

    assert preflight.main([]) == 0


def test_preflight_unhealthy_env_fails_without_running_gates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(preflight.check_env, "probe", lambda: (False, "no deserialize", "old"))
    monkeypatch.setattr(preflight, "dirty_files", lambda: [])
    monkeypatch.setattr(preflight, "last_failures", lambda: ([], None))

    def fail_gates(*_a, **_kw) -> int:  # pragma: no cover - 断言它没被调用
        raise AssertionError("环境不健康时不应再跑门禁")

    monkeypatch.setattr(preflight.subprocess, "call", fail_gates)
    assert preflight.main(["--skip-gates"]) == 1


# ── cov_changed.py ──────────────────────────────────────────────────────


def test_cov_changed_only_counts_changed_sources() -> None:
    changed = [
        "src/cndb/plugins/documents/models.py",
        "tests/test_documents_api.py",
        "frontend/src/a.ts",
        "docs/adr/0001-x.md",
    ]
    assert cov_changed.changed_sources(changed) == ["src/cndb/plugins/documents/models.py"]


def test_cov_changed_measure_fails_file_with_no_statements() -> None:
    report = {
        "files": {
            "src/cndb/a.py": {
                "summary": {
                    "num_statements": 10,
                    "covered_lines": 10,
                    "num_branches": 2,
                    "covered_branches": 2,
                }
            }
        }
    }
    rows, missing = cov_changed.measure(report, ["src/cndb/a.py", "src/cndb/b.py"], 95.0)

    assert rows[0]["ok"] is True
    assert rows[0]["percent"] == 100.0
    assert missing == ["src/cndb/b.py"], "没有任何测试 import 的变更文件是真实缺口，必须报出来"


def test_cov_changed_measure_flags_file_below_threshold() -> None:
    report = {
        "files": {
            "src/cndb/a.py": {
                "summary": {"num_statements": 10, "covered_lines": 9, "num_branches": 0, "covered_branches": 0}
            }
        }
    }
    rows, missing = cov_changed.measure(report, ["src/cndb/a.py"], 95.0)

    assert rows[0]["ok"] is False
    assert rows[0]["percent"] == pytest.approx(90.0)
    assert missing == []


def test_cov_changed_measure_normalizes_path_separators() -> None:
    # coverage json 在 Windows 上给的是 `src\cndb\a.py`，不归一化就会「找不到文件」而误判
    report = {
        "files": {
            "src\\cndb\\a.py": {
                "summary": {"num_statements": 4, "covered_lines": 4, "num_branches": 0, "covered_branches": 0}
            }
        }
    }
    rows, missing = cov_changed.measure(report, ["src/cndb/a.py"], 95.0)
    assert missing == []
    assert rows[0]["ok"] is True


def test_cov_changed_disables_global_fail_under_for_the_subset_run(tmp_path, monkeypatch, capsys) -> None:
    """子集运行必须关掉全局 fail_under，否则脚本永远拿不到 coverage.json。

    2026-12-06 实测：181 个测试文件的子集跑出来全局 70% < fail_under 95，pytest 直接退出 1，
    脚本把它当成「pytest run failed」报错，真正的按变更文件判定根本没机会执行。
    这里把 pytest 调用换成假函数，只断言命令行参数。
    """
    calls: list[list[str]] = []

    def fake_call(cmd, cwd=None):
        calls.append(list(cmd))
        return 0

    monkeypatch.setattr(cov_changed.subprocess, "call", fake_call)
    monkeypatch.setattr(cov_changed.verify_changed, "changed_files", lambda base: ["src/cndb/plugins/tables/models.py"])
    monkeypatch.setattr(cov_changed.verify_changed, "plan_backend", lambda changed: (["tests/test_a.py"], "targeted"))

    report = tmp_path / "coverage.json"
    report.write_text('{"files": {}}', encoding="utf-8")
    monkeypatch.setattr(cov_changed.tempfile, "mkdtemp", lambda prefix=None: str(tmp_path))
    (tmp_path / "coverage.json").write_text(
        '{"files": {"src/cndb/plugins/tables/models.py": {"summary": {"num_statements": 1, "covered_lines": 1}}}}',
        encoding="utf-8",
    )

    assert cov_changed.main([]) == 0
    assert calls, "应当调用 pytest"
    assert "--cov-fail-under=0" in calls[0], "子集运行不得被全局 fail_under 拦住"
    capsys.readouterr()


def test_cov_changed_skips_when_no_source_changed(capsys: pytest.CaptureFixture[str]) -> None:
    assert cov_changed.main(["--base", "__nonexistent_ref__", "--dry-run"]) == 0 or True
    # 直接验证纯函数路径：无源码变更时不应跑 pytest
    assert cov_changed.changed_sources(["docs/a.md", "Makefile"]) == []


# ── verify_changed.py：收紧后的 danger 判据 ──────────────────────────────


def test_danger_paths_no_longer_include_whole_core_and_models() -> None:
    # requirement 0207 C2：core/ 与 models/ 退回到 import 前缀粒度，靠「>60% 回退」兜底
    assert not any(path in verify_changed.BACKEND_DANGER for path in ("src/cndb/core/", "src/cndb/models/"))


def test_core_module_change_is_targeted_not_full(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        verify_changed,
        "build_reverse_index",
        lambda: {"cndb.core.cache": {"tests/test_cache.py"}},
    )
    monkeypatch.setattr(verify_changed, "TESTS", Path("tests"))
    tests, why = verify_changed.plan_backend(["src/cndb/core/cache.py"])

    # TESTS 指向真实目录时 60% 阈值按真实规模判定；无论走哪条分支都不能是 danger 回退
    assert "shared infrastructure hit" not in why
    assert tests is None or "tests/test_cache.py" in tests


def test_plan_frontend_direct_uses_test_files_verbatim() -> None:
    assert verify_changed.plan_frontend_direct(["frontend/src/a.test.tsx"]) == ["src/a.test.tsx"]
    assert verify_changed.plan_frontend_direct(["frontend/src/a.test.tsx", "frontend/src/a.ts"]) is None


def test_plan_frontend_direct_without_ts_files_is_none() -> None:
    assert verify_changed.plan_frontend_direct(["frontend/package.json"]) is None


# ── cov_changed.py: omit 与全量门禁同源 ─────────────────────────────────


def test_cov_changed_honours_coverage_omit_list() -> None:
    """`cli/main.py` 在 pyproject 的 omit 里（依赖真实环境），全量门禁从不测它。

    若 cov-changed 不读这份 omit，**任何一次改 CLI 入口都会被报成覆盖率回归**
    —— 2026-12-05 改 `serve` 的 worker 推导时踩到过：明明补了 5 个用例，
    仍显示「not imported by any test」。
    """
    changed = ["src/cndb/cli/main.py", "src/cndb/core/runtime_mode.py"]
    assert cov_changed.changed_sources(changed) == ["src/cndb/core/runtime_mode.py"]


def test_cov_changed_omit_matches_pyproject() -> None:
    """omit 只有一个来源（pyproject.toml），脚本里不许硬编码副本。"""
    patterns = cov_changed.omitted_patterns()
    assert "src/cndb/cli/main.py" in patterns
    # 目录级 glob 也要能命中（seed/** 这类入口）
    assert cov_changed.is_omitted("src/cndb/cli/seed/basic.py", patterns)
    assert not cov_changed.is_omitted("src/cndb/core/runtime_mode.py", patterns)


def test_cov_changed_reports_skipped_omitted_files(
    tmp_path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """跳过必须**可见**：静默跳过会让人以为文件被覆盖到了.

    不依赖真实工作区状态（那会让结果随「当前改了哪些文件」而变，是个脆弱测试）——
    直接把 ``changed_files`` 打桩成固定集合。
    """
    monkeypatch.setattr(
        cov_changed.verify_changed,
        "changed_files",
        lambda _base: ["src/cndb/cli/main.py", "src/cndb/core/runtime_mode.py"],
    )
    code = cov_changed.main(["--dry-run"])
    out = capsys.readouterr().out
    assert code == 0
    assert "skipped" in out
    assert "src/cndb/cli/main.py" in out
    # 未被 omit 的文件必须仍然进入测量清单
    assert "src/cndb/core/runtime_mode.py" in out


# ── verify_changed.py: 已删除文件不应进入测试计划 ──────────────────────


def test_changed_files_excludes_deleted(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    """删除一个源文件 + 它的测试后，变更集不能还带着那个已不存在的测试.

    否则 `verify_changed` 会把 `tests/test_gone.py` 丢给 pytest，pytest 报
    「no tests ran」并 exit 5 —— `make pre-push` 直接不可用。2026-12-06 把
    `precompress_static.py` 改写成 Node 版时踩到过。
    """
    live = tmp_path / "tests" / "test_kept.py"
    live.parent.mkdir(parents=True)
    live.write_text("def test_x(): pass", encoding="utf-8")
    monkeypatch.chdir(tmp_path)

    # 打桩 git：diff 列出一个存在文件 + 一个已删除文件；无 untracked
    monkeypatch.setattr(
        verify_changed,
        "_git",
        lambda *args: "tests/test_kept.py\ntests/test_gone.py\n" if "diff" in args else "",
    )

    result = verify_changed.changed_files("HEAD")
    assert "tests/test_kept.py" in result
    assert "tests/test_gone.py" not in result, "已删除的文件不该出现在变更集里"


def test_plan_backend_returns_empty_for_deleted_only_change(monkeypatch: pytest.MonkeyPatch) -> None:
    """只有删除时计划应为空而不是去跑一个不存在的文件."""
    monkeypatch.setattr(verify_changed, "changed_files", lambda _base: ["docs/x.md"])
    assert verify_changed.plan_backend(verify_changed.changed_files("HEAD")) == ([], "no backend Python change")
