"""结构化（JSON）日志（2026-12-05 观测批次）.

动机：单机部署没有日志聚合，排障只能按 request_id 人肉 grep 文本日志。JSON 格式让采集器
（或 ``jq``）能直接按字段过滤。三条必须成立：

1. 单行 JSON —— 换行会破坏采集器的行协议；
2. 固定字段齐全（ts / level / logger / message），有 request_id 时必须带；
3. 异常保留完整 traceback（不能为了结构化丢栈）。
"""

from __future__ import annotations

import json
import logging

import pytest

from cndb.core.observability import JsonLogFormatter, bind_request_id


def _record(message: str, *, level: int = logging.INFO, **extra) -> logging.LogRecord:
    record = logging.LogRecord(
        name="cndb.test",
        level=level,
        pathname=__file__,
        lineno=1,
        msg=message,
        args=(),
        exc_info=None,
    )
    for key, value in extra.items():
        setattr(record, key, value)
    return record


class TestJsonLogFormatter:
    def test_single_line_json_with_fixed_fields(self) -> None:
        line = JsonLogFormatter().format(_record("method=GET path=/x status=200"))
        assert "\n" not in line, "必须是单行（多行会破坏采集器行协议）"
        payload = json.loads(line)
        assert payload["level"] == "INFO"
        assert payload["logger"] == "cndb.test"
        assert payload["message"] == "method=GET path=/x status=200"
        assert payload["ts"]

    def test_request_id_is_hoisted_to_top_level(self) -> None:
        with bind_request_id("abc123"):
            payload = json.loads(JsonLogFormatter().format(_record("hello")))
        assert payload["request_id"] == "abc123"

    def test_extra_fields_are_kept(self) -> None:
        payload = json.loads(JsonLogFormatter().format(_record("slow", duration_ms=812.5, user_id=7)))
        assert payload["duration_ms"] == 812.5
        assert payload["user_id"] == 7

    def test_exception_keeps_traceback(self) -> None:
        try:
            raise ValueError("boom")
        except ValueError:
            record = _record("failed", level=logging.ERROR)
            record.exc_info = __import__("sys").exc_info()
        payload = json.loads(JsonLogFormatter().format(record))
        assert "ValueError: boom" in payload["exception"]
        assert "Traceback" in payload["exception"]

    def test_newlines_in_message_stay_escaped(self) -> None:
        line = JsonLogFormatter().format(_record("line1\nline2"))
        assert "\n" not in line
        assert json.loads(line)["message"] == "line1\nline2"

    def test_non_serializable_extra_is_stringified(self) -> None:
        """extra 里塞了对象不该让日志本身抛错（日志失败绝不能影响业务）."""
        payload = json.loads(JsonLogFormatter().format(_record("x", payload=object())))
        assert "payload" not in payload or isinstance(payload["payload"], str)


class TestLogFormatSwitch:
    def test_default_is_text(self) -> None:
        from cndb.core.config import settings

        assert settings.LOG_FORMAT == "text"

    def test_json_mode_installs_json_formatter(self, monkeypatch: pytest.MonkeyPatch) -> None:
        import cndb.core.observability as obs

        pkg = logging.getLogger("cndb")
        saved = pkg.handlers[:]
        pkg.handlers.clear()
        try:
            monkeypatch.setattr(obs, "settings_log_format", lambda: "json")
            obs.configure_logging()
            assert isinstance(pkg.handlers[0].formatter, JsonLogFormatter)
        finally:
            pkg.handlers.clear()
            pkg.handlers.extend(saved)

    def test_text_mode_installs_plain_formatter(self, monkeypatch: pytest.MonkeyPatch) -> None:
        import cndb.core.observability as obs

        pkg = logging.getLogger("cndb")
        saved = pkg.handlers[:]
        pkg.handlers.clear()
        try:
            monkeypatch.setattr(obs, "settings_log_format", lambda: "text")
            obs.configure_logging()
            assert not isinstance(pkg.handlers[0].formatter, JsonLogFormatter)
        finally:
            pkg.handlers.clear()
            pkg.handlers.extend(saved)
