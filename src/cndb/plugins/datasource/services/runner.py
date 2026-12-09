"""运行编排 —— 把一条 job 跑成「抓取 → 归一 → 落表 → 游标推进 → 留痕」.

唯一入口：

- :func:`execute_job`  真正跑一次并写 ``datasource_sync_run``（手动 / 调度 / CLI 共用）
- :func:`preview_job`  只抓不落库，返回行预览与失败明细（向导「抓取预览」用）

失败口径：异常不向外抛（调度器要继续处理下一条），统一落 ``status=failed`` +
``error_message``，并把逐请求失败写进 ``detail``。

ADR 0034 扩展（大规模任务形态）：

- **流式落表**（D1）：所有任务逐批落库（批 10000 行），中途失败
  已落批次保留（幂等 upsert 重跑安全）；
- **批间租约续期**（D10）：``lease`` 句柄由调度器传入，每批续期防 TTL 误抢占。
"""

from __future__ import annotations

import datetime as dt
import logging
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Any, cast

from sqlalchemy.orm import Session, sessionmaker

from cndb.core import task_runner
from cndb.core.crypto import decrypt_secrets
from cndb.core.database import checkpoint_wal
from cndb.plugins.datasource.models import (
    DatasourceSession,
    DatasourceSyncJob,
    DatasourceSyncRun,
    RunStatus,
    RunTrigger,
)
from cndb.plugins.datasource.providers.base import (
    FetchFn,
    FieldTransform,
    PagingSpec,
    RequestSpec,
    SyncJobSpec,
    TimeWindowSpec,
)
from cndb.plugins.datasource.services.cursor import (
    CursorConfig,
    advance,
    window_start,
)
from cndb.plugins.datasource.services.entrant_state import resolve_entrant_values
from cndb.plugins.datasource.services.pipeline import (
    DEFAULT_BATCH_SIZE,
    FetchFailure,
    PipelineOutcome,
    RequestProgress,
    run_pipeline,
)
from cndb.plugins.datasource.services.push import execute_push
from cndb.plugins.datasource.services.write import WriteOutcome, upsert_rows

if TYPE_CHECKING:
    # 仅类型检查用：scheduler 反向依赖本模块，运行期延迟导入避免循环
    from cndb.plugins.datasource.services.scheduler import LeaseHandle

logger = logging.getLogger(__name__)

# 预览默认返回行数（前端表格一屏足够）
PREVIEW_LIMIT = 50

# ADR 0104 已删除的 request_spec 声明键：存量任务命中时显式失败，
# 避免「跑起来但行为变了」的隐性数据差
_REMOVED_REQUEST_KEYS = ("url_hosts", "row_defaults", "row_filter", "workers")


@dataclass(slots=True)
class JobExecution:
    """一次执行的完整结果（run 已落库）."""

    run: DatasourceSyncRun
    outcome: PipelineOutcome | None = None
    write: WriteOutcome | None = None
    cursor_from: str = ""
    cursor_to: str = ""


@dataclass(slots=True)
class PreviewResult:
    """只读预览结果（不落库、不推进游标）."""

    rows: list[dict[str, Any]] = field(default_factory=list)
    total: int = 0
    columns: list[str] = field(default_factory=list)
    plans: int = 0
    succeeded: int = 0
    status: str = RunStatus.SUCCESS.value
    failures: list[dict[str, Any]] = field(default_factory=list)
    normalize_failures: list[dict[str, Any]] = field(default_factory=list)
    cursor_from: str = ""
    cursor_to: str = ""


def execute_job(
    db: Session,
    job: DatasourceSyncJob,
    *,
    trigger: RunTrigger | str = RunTrigger.MANUAL,
    user: Any = None,
    fetch: FetchFn | None = None,
    now: dt.datetime | None = None,
    lease: LeaseHandle | None = None,
    existing_run: DatasourceSyncRun | None = None,
) -> JobExecution:
    """执行一次同步并写入运行记录.

    Args:
        db: 会话（运行记录 / 游标 / last_status 都写这里）。
        job: 任务定义。
        trigger: 触发来源，落库用于区分手动与调度。
        user: 触发用户（行级写范围判定）；定时任务传 ``None``。
        fetch: 注入的抓取函数（测试用假源）。
        now: 注入的当前时刻（测试用）。
        lease: 调度器持有的租约句柄（ADR 0034 D10）；批间续期，易主即终止。
        existing_run: 预先建好的运行记录（后台运行路径，ADR 0037 D1）；
            缺省时本次新建（调度 / CLI 旧行为）。
    """
    started = now or dt.datetime.now(dt.UTC)
    started_clock = time.perf_counter()
    trigger_value = str(trigger)

    run = existing_run
    if run is None:
        run = DatasourceSyncRun(
            job_id=job.id,
            status=RunStatus.RUNNING.value,
            trigger=trigger_value,
            started_at=started,
        )
        db.add(run)
        # 运行开始即写 running，前端刷新后可据任务状态恢复进度轮询（ADR 0037 D4）
        job.last_status = RunStatus.RUNNING.value
        job.last_run_at = _as_utc(started)
        db.add(job)
    db.commit()
    db.refresh(run)

    progress = RequestProgress()

    # 游标配置解析放在 try 内：坏配置要落成 failed 运行记录，而不是炸掉调度器
    cursor_config = CursorConfig(strategy="none")
    today = _as_utc(started).date().isoformat()
    cursor_from = ""
    cursor_to = ""

    try:
        cursor_config = CursorConfig.from_dict(job.cursor)
        cursor_from = window_start(cursor_config, today=today) or ""
        session = db.get(DatasourceSession, job.session_id) if job.session_id else None

        if getattr(job, "direction", "pull") == "push":
            push = execute_push(db, job, run, session=session)
            if push.failed_batches:
                # 有失败批次时不推进游标，下次重试覆盖失败行（成功行需由接收方幂等处理）
                push.cursor_to = push.cursor_from
            outcome = PipelineOutcome(
                plans=push.batches,
                succeeded=max(0, push.batches - push.failed_batches),
                failures=[
                    FetchFailure(label=f"batch {item.get('batch')}", error=str(item.get("error") or ""))
                    for item in push.failures
                ],
            )
            write = WriteOutcome(
                fetched=push.rows_read,
                inserted=push.pushed,
                skipped=push.failed_batches,
            )
            _finalize(
                run,
                outcome=outcome,
                write=write,
                cursor_from=push.cursor_from,
                cursor_to=push.cursor_to,
                started_clock=started_clock,
                now=started,
                progress=progress,
            )
            # _finalize 的口径是「抓取」；推送补充自己的统计块
            run.detail["push"] = {
                "rows_read": push.rows_read,
                "pushed": push.pushed,
                "batches": push.batches,
                "failed_batches": push.failed_batches,
                "responses": push.responses,
            }
            _update_job_state(db, job, status=run.status, run_at=started, cursor=cursor_config, cursor_to="")
            if push.cursor_to:
                job.cursor = {**(job.cursor or {}), "value": push.cursor_to}
                db.add(job)
                db.commit()
            _record_event(db, job, run, user=user)
            _dispatch_sync_finished(db, job, run)
            _checkpoint_wal(db)
            return JobExecution(
                run=run,
                outcome=outcome,
                write=write,
                cursor_from=push.cursor_from,
                cursor_to=push.cursor_to,
            )

        spec = build_job_spec(
            job,
            cursor_from=cursor_from,
            today=today,
            session=session,
            db=db,
        )

        state = _StreamingState(db, job, cursor_config, user=user, lease=lease, run=run, progress=progress)
        outcome = run_pipeline(
            spec,
            fetch=fetch,
            rate_limit_ms=max(0, job.rate_limit_ms or 0),
            on_batch=state.on_batch,
            batch_size=DEFAULT_BATCH_SIZE,
            progress=progress,
        )
        write_outcome = state.write
        cursor_to = state.cursor_to

        _finalize(
            run,
            outcome=outcome,
            write=write_outcome,
            cursor_from=cursor_from,
            cursor_to=cursor_to,
            started_clock=started_clock,
            now=started,
            progress=progress,
        )
        _update_job_state(db, job, status=run.status, run_at=started, cursor=cursor_config, cursor_to=cursor_to)
        _record_event(db, job, run, user=user)
        _dispatch_sync_finished(db, job, run)
        _checkpoint_wal(db)
        return JobExecution(run=run, outcome=outcome, write=write_outcome, cursor_from=cursor_from, cursor_to=cursor_to)
    except Exception as exc:  # 运行失败不抛给调度器，落记录后继续
        logger.warning("同步任务 %s 执行失败: %s", job.id, exc, exc_info=True)
        db.rollback()
        run.status = RunStatus.FAILED.value
        run.error_message = str(exc)[:1000]
        run.finished_at = _as_utc(started)
        run.duration_ms = int((time.perf_counter() - started_clock) * 1000)
        run.cursor_from = cursor_from
        # 失败也落一次进度快照，前端可看到「跑到第几个请求」
        run.progress_total, run.progress_done, run.progress_entrant = progress.snapshot()
        db.add(run)
        _update_job_state(db, job, status=RunStatus.FAILED.value, run_at=started, cursor=cursor_config, cursor_to="")
        _record_event(db, job, run, user=user)
        _dispatch_sync_finished(db, job, run)
        _checkpoint_wal(db)
        return JobExecution(run=run, cursor_from=cursor_from)


def create_run(
    db: Session,
    job: DatasourceSyncJob,
    *,
    trigger: RunTrigger | str = RunTrigger.MANUAL,
    now: dt.datetime | None = None,
) -> DatasourceSyncRun:
    """建一条 running 运行记录并同步任务状态（ADR 0037 D1）.

    后台运行路径先落记录再释放请求，前端可立即拿到 run_id 并轮询进度；
    调度 / CLI 不经过本函数（由 :func:`execute_job` 内部建记录，行为不变）。
    """
    started = _as_utc(now or dt.datetime.now(dt.UTC))
    run = DatasourceSyncRun(
        job_id=job.id,
        status=RunStatus.RUNNING.value,
        trigger=str(trigger),
        started_at=started,
    )
    db.add(run)
    job.last_status = RunStatus.RUNNING.value
    job.last_run_at = started
    db.add(job)
    db.commit()
    db.refresh(run)
    return run


def session_factory(db: Session) -> Any:
    """按现会话的 engine 新建 session 工厂（后台线程独立连接）."""
    return sessionmaker(bind=db.get_bind(), autoflush=False, autocommit=False)


def start_job(
    db: Session,
    job: DatasourceSyncJob,
    *,
    trigger: RunTrigger | str = RunTrigger.MANUAL,
    user: Any = None,
    lease: LeaseHandle | None = None,
    now: dt.datetime | None = None,
    spawn: Any = None,
) -> DatasourceSyncRun:
    """建运行记录后转后台线程执行，立即返回该记录（ADR 0037 D1）.

    ``spawn`` 供测试注入同步执行器（默认起守护线程）；后台执行使用同一 engine
    新建 session，不与请求期 session 共享连接。
    """
    run = create_run(db, job, trigger=trigger, now=now)
    launcher = spawn or _spawn_execution
    launcher(session_factory(db), run.id, job.id, getattr(user, "id", None), lease, str(trigger))
    # 刷新一次：后台线程尚未跑完时仍为 running；测试同步桩跑完时直接拿到最终状态
    db.refresh(run)
    return run


def execute_run_in_background(
    factory: Any,
    run_id: int,
    job_id: int,
    user_id: int | None,
    lease: LeaseHandle | None,
    trigger: str,
) -> None:
    """后台执行入口：新 session 重载 job/user/run 后复用 :func:`execute_job`.

    异常在 ``execute_job`` 内已落 failed 记录；这里只保证租约释放与 session 关闭。
    """
    from cndb.plugins.accounts.models import User  # 延迟导入避免插件耦合

    db = factory()
    try:
        job = db.get(DatasourceSyncJob, job_id)
        run = db.get(DatasourceSyncRun, run_id)
        user = db.get(User, user_id) if user_id is not None else None
        if job is None or run is None:
            logger.warning("后台同步跳过：任务 %s 或运行 %s 已不存在", job_id, run_id)
            return
        execute_job(db, job, trigger=trigger, user=user, lease=lease, existing_run=run)
    except Exception as exc:  # 兜底：单次运行的意外异常不向外抛
        logger.exception("后台同步执行异常 [job=%s run=%s]: %s", job_id, run_id, exc)
    finally:
        if lease is not None:
            from cndb.plugins.datasource.services.scheduler import release_lease

            try:
                release_lease(db, job_id, lease.owner)
            except Exception:  # 释放失败不掩盖主异常
                logger.exception("后台同步释放租约失败 [job=%s]", job_id)
        db.close()


def _spawn_execution(
    factory: Any,
    run_id: int,
    job_id: int,
    user_id: int | None,
    lease: LeaseHandle | None,
    trigger: str,
) -> None:
    """默认后台执行器：守护线程（进程退出即回收，不阻塞关闭）."""
    task_runner.spawn(
        f"datasource-sync-{run_id}",
        lambda: execute_run_in_background(factory, run_id, job_id, user_id, lease, trigger),
    )


def preview_job(
    job: DatasourceSyncJob,
    *,
    fetch: FetchFn | None = None,
    now: dt.datetime | None = None,
    limit: int = PREVIEW_LIMIT,
    session: DatasourceSession | None = None,
    db: Session | None = None,
) -> PreviewResult:
    """抓一次做预览：不落库、不推进游标、不写运行记录.

    ``db`` 仅用于解析 ``entrant_source`` 动态标的；缺省时只用静态 ``entrant_keys``。
    """
    current = now or dt.datetime.now(dt.UTC)
    today = _as_utc(current).date().isoformat()
    cursor_config = CursorConfig.from_dict(job.cursor)
    cursor_from = window_start(cursor_config, today=today) or ""

    spec = build_job_spec(
        job,
        cursor_from=cursor_from,
        today=today,
        session=session,
        db=db,
    )
    outcome = run_pipeline(spec, fetch=fetch, rate_limit_ms=max(0, int(job.rate_limit_ms or 0)))
    normalized = outcome.normalize
    columns: list[str] = []
    if outcome.rows:
        columns = list(outcome.rows[0].keys())
    return PreviewResult(
        rows=outcome.rows[: max(1, limit)],
        total=len(outcome.rows),
        columns=columns,
        plans=outcome.plans,
        succeeded=outcome.succeeded,
        status=outcome.status,
        failures=[_failure_dict(item) for item in outcome.failures],
        normalize_failures=(
            [
                {"row_index": item.row_index, "field": item.field, "reason": item.reason}
                for item in normalized.failures[:50]
            ]
            if normalized is not None
            else []
        ),
        cursor_from=cursor_from,
        cursor_to=advance(cursor_config, outcome.rows) or "",
    )


# ── 配置还原 ─────────────────────────────────────


def build_job_spec(
    job: DatasourceSyncJob,
    *,
    cursor_from: str,
    today: str,
    session: DatasourceSession | None = None,
    db: Session | None = None,
) -> SyncJobSpec:
    """把 DB 里的 JSON 声明还原成 ``SyncJobSpec``，注入时间窗口与会话凭证.

    会话（M5）贡献两部分：``headers`` 作为请求头**铺底**（job 自己的同名头优先），
    ``secrets`` 作为模板变量（请求模板里写 ``{api_key}`` 即可）。

    标的集合（ADR 0034 D3）：``entrant_source`` 声明动态来源时（需 ``db``），
    运行时查同工作区数据表目标字段 distinct 值与静态 ``entrant_keys`` 并集。
    """
    payload = dict(job.request_spec or {})
    extra_variables: dict[str, Any] = {}
    if session is not None:
        merged_headers = {**(session.headers or {}), **(payload.get("headers_template") or {})}
        if merged_headers:
            payload["headers_template"] = merged_headers
        # 密钥列在库里是密文（core.crypto）；解密失败直接抛 SecretDecryptError，
        # 由外层 try 落成 failed 运行记录 —— 静默降级成空密钥只会变成难查的 401
        extra_variables = decrypt_secrets(session.secrets)
    # 内置提示词变量（ADR 0014）：today 由本次运行时钟统一给出，保证重放一致
    extra_variables["today"] = today
    request = request_spec_from_payload(payload, cursor_from=cursor_from, today=today)
    entrant_values = tuple(job.entrant_keys or ())
    if job.entrant_source and db is not None:
        entrant_values = resolve_entrant_values(db, job)
    return SyncJobSpec(
        request=request,
        provider=job.provider,
        entrant_param=job.entrant_param,
        entrant_values=entrant_values,
        match_keys=tuple(job.match_keys or ()),
        field_mapping=field_mapping_from_payload(job.field_mapping),
        parser=job.parser,
        extra_variables=extra_variables,
    )


def request_spec_from_payload(
    payload: Mapping[str, Any] | None,
    *,
    cursor_from: str = "",
    today: str = "",
) -> RequestSpec:
    """JSON → ``RequestSpec``（只认白名单键，多余键忽略，避免历史配置阻塞运行）."""
    data = dict(payload or {})
    if not data.get("url_template"):
        raise ValueError("request_spec.url_template 缺失")
    removed = [key for key in _REMOVED_REQUEST_KEYS if key in data]
    if removed:
        raise ValueError(f"request_spec 含已删除的声明键（ADR 0104）: {', '.join(removed)}")
    time_window = dict(data.get("time_window") or {})
    if cursor_from and today and time_window.get("mode", "none") != "none":
        time_window["start"] = cursor_from
        time_window["end"] = today
    record_mode = str(data.get("record_mode") or "rows")
    if record_mode not in ("rows", "columns"):
        raise ValueError(f"request_spec.record_mode 非法: {record_mode!r}（ADR 0104 已删除 rows_array）")
    data_path = data.get("data_path") or None
    if isinstance(data_path, str) and "|" in data_path:
        raise ValueError("request_spec.data_path 不再支持 | 候选路径（ADR 0104）")
    return RequestSpec(
        url_template=str(data["url_template"]),
        method=str(data.get("method") or "GET"),
        headers_template=dict(data.get("headers_template") or {}),
        params_template=dict(data.get("params_template") or {}),
        body_template=data.get("body_template"),
        data_path=data_path,
        record_mode=record_mode,
        record_layout=dict(data.get("record_layout") or {}),
        encoding=str(data.get("encoding") or "utf-8"),
        timeout=float(data.get("timeout") or 15.0),
        paging=PagingSpec(**dict(data.get("paging") or {})),
        time_window=TimeWindowSpec(**time_window),
    )


def field_mapping_from_payload(payload: Mapping[str, Any] | None) -> dict[str, FieldTransform | None]:
    """JSON → ``{源字段: FieldTransform | None}``；null 表示丢弃该字段."""
    mapping: dict[str, FieldTransform | None] = {}
    for source, value in dict(payload or {}).items():
        if value is None:
            mapping[source] = None
            continue
        if isinstance(value, str):
            mapping[source] = FieldTransform(name=value)
            continue
        if isinstance(value, Mapping):
            if "scale" in value:
                raise ValueError(f"field_mapping[{source!r}].scale 已删除（ADR 0104）")
            name = value.get("name") or source
            mapping[source] = FieldTransform(
                name=str(name),
                field_type=str(value.get("field_type") or "text"),
            )
            continue
        raise ValueError(f"field_mapping[{source!r}] 必须是对象 / 字符串 / null")
    return mapping


def validate_request_spec(payload: Mapping[str, Any] | None) -> RequestSpec:
    """创建 / 更新时的请求模板校验.

    ``time_window`` 为 ``range`` 时，``start`` / ``end`` 是运行时由游标注入的，
    创建阶段用占位日期通过校验（否则合法配置会被判非法）。
    """
    data = dict(payload or {})
    window = dict(data.get("time_window") or {})
    if window.get("mode") == "range":
        window.setdefault("start", "1970-01-01")
        window.setdefault("end", "1970-01-01")
        data["time_window"] = window
    return request_spec_from_payload(data)


# ── 内部 ─────────────────────────────────────────


class _StreamingState:
    """流式落表状态（ADR 0034 D1/D10）：逐批落库 + 窗口游标推进 + 租约续期.

    只在管线主线程回调（无并发），批间计数跨批累积；中途失败时已落批次保留，
    重跑由幂等 upsert 自然衔接。
    """

    __slots__ = (
        "_cursor",
        "_db",
        "_job",
        "_lease",
        "_progress",
        "_run",
        "_user",
        "cursor_to",
        "write",
    )

    def __init__(
        self,
        db: Session,
        job: DatasourceSyncJob,
        cursor_config: CursorConfig,
        *,
        user: Any,
        lease: LeaseHandle | None,
        run: DatasourceSyncRun | None = None,
        progress: RequestProgress | None = None,
    ) -> None:
        self._db = db
        self._job = job
        self._cursor = cursor_config
        self._user = user
        self._lease = lease
        self._run = run
        self._progress = progress
        self.write = WriteOutcome()
        # 窗口策略空跑时保留原游标（与 advance 的「无新数据不推进」语义一致）
        self.cursor_to = cursor_config.value if cursor_config.is_windowed and cursor_config.value else ""

    def on_batch(self, rows: Sequence[Mapping[str, Any]]) -> None:
        """流式回调：落库 → 推进游标 → 进度回写并统一提交 → 续租；异常向外抛（终止整轮）.

        ``rows`` 已由管线归一（每行是全新独立 dict，ADR 0043 D2 行所有权边界），
        这里只做浅列表拷贝保留 ``list`` 契约，不再复制行对象。
        """
        batch = cast("list[dict[str, Any]]", list(rows))
        outcome = _persist_rows(self._db, self._job, batch, user=self._user)
        self.write.fetched += outcome.fetched
        self.write.inserted += outcome.inserted
        self.write.updated += outcome.updated
        self.write.skipped += outcome.skipped
        self.write.failed_rows += outcome.failed_rows
        self.write.match_keys = outcome.match_keys or self.write.match_keys
        if self._cursor.is_windowed:
            candidate = advance(self._cursor, batch)
            if candidate and (not self.cursor_to or candidate > self.cursor_to):
                self.cursor_to = candidate
        self._publish_progress()
        self._renew_lease()

    def _publish_progress(self) -> None:
        """把本轮累计计数与请求级进度提交到运行记录（ADR 0037 D4、ADR 0039 D5）.

        只在管线主线程按批调用，进度最多滞后一个批次；本批的游标变更
        与进度在**同一次提交**里落库（提交次数每批一次），随后租约续期。
        """
        if self._run is not None:
            self._run.fetched = self.write.fetched
            self._run.inserted = self.write.inserted
            self._run.updated = self.write.updated
            self._run.skipped = self.write.skipped
            if self._progress is not None:
                total, done, entrant = self._progress.snapshot()
                self._run.progress_total = total
                self._run.progress_done = done
                self._run.progress_entrant = entrant
            self._db.add(self._run)
        self._db.commit()

    def _renew_lease(self) -> None:
        """批间续期租约（ADR 0034 D10）；易主即抛错终止（外层落 failed 留痕）."""
        if self._lease is None:
            return
        from cndb.plugins.datasource.services.scheduler import renew_lease  # 延迟导入避免循环依赖

        if not renew_lease(self._db, self._lease, now=dt.datetime.now(dt.UTC)):
            raise RuntimeError(f"同步任务 {self._job.id} 的租约已易主，终止运行")


def _persist_rows(
    db: Session,
    job: DatasourceSyncJob,
    rows: list[dict[str, Any]],
    *,
    user: Any,
) -> WriteOutcome:
    """写入目标表；未绑定表时跳过（只留抓取结果）.

    落表走轻量模式（ADR 0035 D2）：同步任务每批都付列画像 / 参考列推荐 /
    全表选项同步的固定开销，而报表产物无人消费；校验与幂等匹配不变。
    """
    if not rows or job.table_id is None:
        return WriteOutcome(fetched=len(rows))
    from cndb.plugins.tables.models import DataTable

    table = db.get(DataTable, job.table_id)
    if table is None:
        raise ValueError(f"目标表不存在: table_id={job.table_id}")
    return upsert_rows(
        db.get_bind(),
        db,
        table,
        rows,
        match_keys=job.match_keys or (),
        user=user,
        light=True,
    )


def _finalize(
    run: DatasourceSyncRun,
    *,
    outcome: PipelineOutcome,
    write: WriteOutcome,
    cursor_from: str,
    cursor_to: str,
    started_clock: float,
    now: dt.datetime,
    progress: RequestProgress | None = None,
) -> None:
    normalized = outcome.normalize
    run.status = outcome.status
    run.fetched = write.fetched
    run.inserted = write.inserted
    run.updated = write.updated
    run.skipped = write.skipped
    if progress is not None:
        total, done, entrant = progress.snapshot()
        run.progress_total = total
        run.progress_done = done
        run.progress_entrant = entrant
    run.cursor_from = cursor_from
    run.cursor_to = cursor_to
    run.finished_at = _as_utc(now)
    run.duration_ms = int((time.perf_counter() - started_clock) * 1000)
    run.detail = {
        "plans": outcome.plans,
        "succeeded": outcome.succeeded,
        "failures": [_failure_dict(item) for item in outcome.failures],
        "normalize_failures": (
            [
                {"row_index": item.row_index, "field": item.field, "reason": item.reason}
                for item in normalized.failures[:100]
            ]
            if normalized is not None
            else []
        ),
        "dropped_fields": normalized.dropped if normalized is not None else 0,
        "response_metadata": outcome.metadata[:50],
    }
    if outcome.status == RunStatus.FAILED.value and outcome.failures:
        run.error_message = "; ".join(f"{item.label}: {item.error}" for item in outcome.failures[:3])[:1000]
    if normalized is not None:
        # 明细有界（ADR 0043 D5）：总量只进日志，detail 口径保持「前 100 条」
        failed_total = int(getattr(normalized, "failed_total", len(normalized.failures)))
        if failed_total > len(normalized.failures):
            logger.info(
                "运行 %s 归一失败 %d 条，detail 只保留前 %d 条",
                getattr(run, "id", None),
                failed_total,
                len(normalized.failures),
            )


def _checkpoint_wal(db: Session) -> None:
    """运行收尾的 WAL 截断（ADR 0043 D4）：best-effort，任何失败都不影响运行结果."""
    try:
        bind = db.get_bind()
    except Exception:  # pragma: no cover - 会话已关闭属异常路径
        logger.debug("读取运行会话的引擎失败，跳过 WAL checkpoint", exc_info=True)
        return
    try:
        checkpoint_wal(bind)
    except Exception:  # pragma: no cover - checkpoint_wal 自身已吞错，此处兜底
        logger.warning("WAL checkpoint 异常，跳过（不影响运行记录）", exc_info=True)


def _update_job_state(
    db: Session,
    job: DatasourceSyncJob,
    *,
    status: str,
    run_at: dt.datetime,
    cursor: CursorConfig,
    cursor_to: str,
) -> None:
    job.last_run_at = _as_utc(run_at)
    job.last_status = status
    if cursor.is_windowed and cursor_to:
        # 用 replace 而非重建：JSON 里未识别的历史键由 from_dict 统一拒绝，避免静默丢掉
        job.cursor = replace(cursor, value=cursor_to).to_dict()
    db.add(job)
    db.commit()
    db.refresh(job)


def _record_event(db: Session, job: DatasourceSyncJob, run: DatasourceSyncRun, *, user: Any) -> None:
    from cndb.core.events import ACTION_DATASOURCE_SYNC, TARGET_DATASOURCE, record_event

    record_event(
        db,
        ACTION_DATASOURCE_SYNC,
        summary=f"数据同步「{job.name}」{run.status}（新增 {run.inserted} / 更新 {run.updated}）",
        target_type=TARGET_DATASOURCE,
        target_id=job.id,
        workspace_id=job.workspace_id,
        actor_id=getattr(user, "id", None),
        actor_name=getattr(user, "username", None),
        detail={
            "run_id": run.id,
            "trigger": run.trigger,
            "status": run.status,
            "fetched": run.fetched,
            "inserted": run.inserted,
            "updated": run.updated,
            "skipped": run.skipped,
            "cursor_from": run.cursor_from,
            "cursor_to": run.cursor_to,
        },
    )


def _dispatch_sync_finished(db: Session, job: DatasourceSyncJob, run: DatasourceSyncRun) -> None:
    """同步运行落库后触发流水线（ADR 0076 P1；尽力而为，失败不影响同步终态）."""
    try:
        from cndb.plugins.pipeline.services.triggers import (
            EVENT_SYNC_FINISHED,
            dispatch_event,
        )

        dispatch_event(
            db,
            EVENT_SYNC_FINISHED,
            workspace_id=job.workspace_id,
            payload={
                "job_id": job.id,
                "run_id": run.id,
                "status": run.status,
                "table_id": job.table_id,
            },
        )
    except Exception:
        logger.warning("同步完成事件分发失败，跳过", exc_info=True)


def _failure_dict(item: Any) -> dict[str, Any]:
    return {
        "label": item.label,
        "entrant": item.entrant,
        "page": item.page,
        "error": item.error,
    }


def _as_utc(value: dt.datetime) -> dt.datetime:
    return value.replace(tzinfo=dt.UTC) if value.tzinfo is None else value.astimezone(dt.UTC)


__all__ = [
    "PREVIEW_LIMIT",
    "JobExecution",
    "PreviewResult",
    "build_job_spec",
    "execute_job",
    "field_mapping_from_payload",
    "preview_job",
    "request_spec_from_payload",
    "validate_request_spec",
]
