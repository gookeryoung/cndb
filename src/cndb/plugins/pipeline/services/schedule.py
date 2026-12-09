"""流水线定时触发的 cron 解析（ADR 0264 D5：从 datasource 内联，语义不变）.

只保留 pipeline 定时调度真正用到的部分：5 段 cron（分 时 日 月 周）的校验与
分钟级命中判定。**不**包含数据同步的 ``ScheduleConfig`` / ``is_due`` / 重试退避
——那些随数据同步功能一并下线。

判定口径（与内联前逐条一致）：

- 字段范围：分 0-59 / 时 0-23 / 日 1-31 / 月 1-12 / 周 0-6（0 = 周日）；
- 支持 ``*`` / ``*/n`` / ``a-b`` / ``a-b`` 区间 / 逗号列表；
- 非法表达式抛 :class:`CronError`（调用方按「单个定义 cron 非法不拖垮整轮 tick」处理）；
- 周字段按 ``isoweekday() % 7`` 折算，使周日为 0。
"""

from __future__ import annotations

import datetime as dt
from typing import cast


class CronError(ValueError):
    """cron 表达式非法（段数 / 取值 / 反向区间）."""


def cron_matches(expr: str, moment: dt.datetime) -> bool:
    """判断 ``moment`` 是否命中 5 段 cron 表达式（分钟级）."""
    minute, hour, dom, month, dow = parse_cron(expr)
    return (
        _match_field(minute, moment.minute)
        and _match_field(hour, moment.hour)
        and _match_field(dom, moment.day)
        and _match_field(month, moment.month)
        and _match_field(dow, moment.isoweekday() % 7)
    )


def parse_cron(expr: str) -> tuple[str, str, str, str, str]:
    """校验并拆分 cron 表达式为 ``(minute, hour, dom, month, dow)``."""
    parts = expr.split()
    if len(parts) != 5:
        raise CronError(f"cron 表达式必须是 5 段（分 时 日 月 周）: {expr!r}")
    ranges = ((0, 59), (0, 23), (1, 31), (1, 12), (0, 6))
    for part, (low, high) in zip(parts, ranges, strict=True):
        _validate_field(part, low, high, expr)
    return cast("tuple[str, str, str, str, str]", tuple(parts))


def _validate_field(part: str, low: int, high: int, expr: str) -> None:
    for item in part.split(","):
        if item == "*":
            continue
        if item.startswith("*/"):
            _check_int(item[2:], 1, high, expr)
            continue
        if "-" in item:
            start, _, end = item.partition("-")
            begin = _check_int(start, low, high, expr)
            finish = _check_int(end, low, high, expr)
            if begin > finish:
                raise CronError(f"cron 区间反向: {item!r}（{expr!r}）")
            continue
        _check_int(item, low, high, expr)


def _check_int(text: str, low: int, high: int, expr: str) -> int:
    try:
        value = int(text)
    except ValueError as exc:
        raise CronError(f"cron 字段无法解析: {text!r}（{expr!r}）") from exc
    if not low <= value <= high:
        raise CronError(f"cron 字段超出范围 {low}-{high}: {text!r}（{expr!r}）")
    return value


def _match_field(part: str, value: int) -> bool:
    for item in part.split(","):
        if item == "*":
            return True
        if item.startswith("*/"):
            step = int(item[2:])
            if step > 0 and value % step == 0:
                return True
            continue
        if "-" in item:
            start, _, end = item.partition("-")
            if int(start) <= value <= int(end):
                return True
            continue
        if int(item) == value:
            return True
    return False


__all__ = ["CronError", "cron_matches", "parse_cron"]
