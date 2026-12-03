"""锁定 deploy-tencent 解析 PyPI 元数据的轮询窗口（ADR 0008 / 发布链路）.

为什么需要这条：v0.5.12 的 Release 里 `Build & Publish PyPI` 是 success，但紧随其后的
`Deploy to Tencent Cloud` 变红，日志是「PyPI 元数据取不到 cndb==0.5.12：HTTP 404」，
4 次 ×15s 的窗口（60s）内元数据一直没可读，只能人工 `gh workflow run` 补跑。
「上传成功」不等于「元数据可读」，窗口不能按理想值收紧——这里用静态断言把它钉住。
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parent.parent
WORKFLOW = ROOT / ".github" / "workflows" / "deploy-tencent.yml"


def _wheel_step_script() -> str:
    """取出 `id: wheel` 步骤的 `run:` 脚本正文."""
    workflow = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))
    for step in workflow["jobs"]["deploy"]["steps"]:
        if step.get("id") == "wheel":
            return step["run"]
    raise AssertionError("deploy-tencent.yml 里找不到 id: wheel 的步骤")


def _delays(script: str) -> list[int]:
    match = re.search(r"^delays = (\[[^\]]*\])$", script, re.MULTILINE)
    if match is None:
        raise AssertionError("wheel 步骤里没有 delays = [...] 退避表")
    return [int(item) for item in re.findall(r"\d+", match.group(1))]


def _total_wait(delays: list[int]) -> int:
    return sum(delays)


def test_retry_window_covers_pypi_propagation() -> None:
    """窗口至少 4 分钟：v0.5.12 的 60s 窗口不够用，收紧会重演「Release 红、需手动补跑」."""
    delays = _delays(_wheel_step_script())
    assert _total_wait(delays) >= 240, f"轮询窗口 {_total_wait(delays)}s 过短"


def test_retry_backoff_is_non_decreasing_and_bounded() -> None:
    """退避单调不减且单次不超过 30s：退避的意义是省请求，不是把 job 挂死."""
    delays = _delays(_wheel_step_script())
    assert delays == sorted(delays), f"退避表不单调: {delays}"
    assert max(delays) <= 30, f"单次等待过长: {max(delays)}s"
    assert min(delays) > 0, "退避表不能有 0 秒项"


def test_retry_sleep_uses_the_table() -> None:
    """`time.sleep` 必须吃表里的值——写死常量会让退避表变成装饰."""
    script = _wheel_step_script()
    assert "for attempt, wait in enumerate(delays, start=1):" in script
    assert "time.sleep(wait)" in script
    assert not re.search(r"time\.sleep\(\d", script), "仍有写死的 sleep 秒数"


def test_failure_message_points_at_release() -> None:
    """轮询耗尽的消息要指向 release 的 pypi job，否则排障会先怀疑部署脚本."""
    script = _wheel_step_script()
    match = re.search(r'sys\.exit\(f"PyPI 元数据取不到[^"]*"\)', script)
    assert match is not None
    assert "release.yml" in match.group(0)


@pytest.mark.parametrize("needed_seconds", [60, 120, 240])
def test_reported_window_covers_observed_delays(needed_seconds: int) -> None:
    """回归口径：实际观测到的最长等待落在窗口内（而不是刚好卡在边界）."""
    delays = _delays(_wheel_step_script())
    assert _total_wait(delays) >= needed_seconds
