"""cndb FastAPI 应用入口.

职责：
- 组装 FastAPI app（配置/中间件/lifespan）
- 启动时自动发现并挂载所有插件
- 暴露框架级元路由（/api/health /api/plugins /api/navigation）
- 不承载业务逻辑，业务由 plugins 按需挂载
- 使用 FastAPIOffline，Swagger UI / ReDoc 静态资源从本地加载，避免外网依赖

启动方式：
- cndb serve（CLI 入口，见 runner.py）
- uvicorn cndb.app:app --reload
"""

from __future__ import annotations

import logging
import re
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi_offline import FastAPIOffline

from cndb.core.brotli_static import BrotliStaticMiddleware
from cndb.core.compression_middleware import NegotiatedCompressionMiddleware
from cndb.core.config import settings
from cndb.core.errors import CndbError
from cndb.core.events_api import register_event_routes
from cndb.core.migrations import ensure_db_migrated
from cndb.core.observability import RequestObservabilityMiddleware, configure_logging, get_request_id
from cndb.core.plugin_registry import plugin_registry
from cndb.core.system_api import register_system_routes
from cndb.plugins.documents.routers.public import router as documents_public_router

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None]:
    """应用生命周期管理.

    启动时自动执行数据库迁移（alembic upgrade head），
    确保 schema 处于最新版本。首次运行的全新数据库会自动 create_all。
    迁移失败时给出可操作指引（备份恢复/重建），而非裸 traceback。
    """
    # 运行时形态自检（ADR 0218 D3）：多 worker / defer 长任务模式的代价必须
    # 在启动日志里可见。**不阻断启动**（评审结论），但会 WARNING 并在
    # /api/health/ready 暴露 singleton_state 供运维核对。
    try:
        from cndb.core.runtime_mode import check_runtime_safety

        check_runtime_safety()
    except Exception:
        logger.warning("运行时形态自检失败（忽略，按默认单 worker 运行）", exc_info=True)

    try:
        ensure_db_migrated()
    except Exception as exc:
        logger.critical("数据库初始化失败，服务无法启动: %s", exc, exc_info=True)
        raise RuntimeError(
            "数据库初始化失败，服务无法启动。\n"
            "  处理建议：\n"
            "  1. 检查数据库文件所在目录是否可写（默认 data/ 下 cndb.db）；\n"
            "  2. 使用 cndb restore 从最近备份恢复（推荐，可自动对齐 schema）；\n"
            "  3. 确认无可用备份后再考虑备份后删除数据库文件重建（会丢数据）。\n"
            f"  原始错误：{exc}"
        ) from exc

    # 回收上一进程遗留的"进行中"任务（进程重启会把后台线程带走，任务行会永远停在
    # "运行中 5%"，前端因此表现为"卡住且无报错"）。三处同类任务各有兜底：
    # 导入（import_tasks）/ 治理（core.task_recovery）/ 流水线运行（core.task_recovery）。
    try:
        from cndb.core.task_recovery import reclaim_all_on_startup
        from cndb.plugins.tables.services.importing.import_tasks import reclaim_on_startup

        reclaimed = reclaim_on_startup()
        if reclaimed:
            logger.warning("启动时回收了 %d 个中断的导入任务（已标记失败并说明原因）", reclaimed)
        others = reclaim_all_on_startup()
        if others.get("governance") or others.get("pipeline"):
            logger.warning(
                "启动时回收中断任务：治理 %d 个、流水线运行 %d 个（已标记失败并说明原因）",
                others.get("governance", 0),
                others.get("pipeline", 0),
            )
    except Exception:
        logger.warning("启动时回收中断任务失败（忽略）", exc_info=True)

    # 工作区存储用量快照的后台刷新线程（ADR 0024）：管理台「空间分配」等入口
    # 只读快照，用量改由后台按周期重算，避免请求内逐表逐行统计把页面拖住。
    try:
        from cndb.core.storage_refresh import start_storage_refresher

        start_storage_refresher()
    except Exception:
        logger.warning("启动存储用量快照刷新线程失败（管理台将退化为懒计算）", exc_info=True)

    # 帮助文档图示例的后台重建线程（ADR 0030）：图示由「构建代码 + 真实数据源」
    # 生成 SVG，请求期按指纹即时重建，后台再按周期全量重建一次兜底 ——
    # 代码 / 示例数据更新后图示不会停留在旧版本。
    try:
        from cndb.plugins.help.services.figures import start_figure_refresher

        start_figure_refresher()
    except Exception:
        logger.warning("启动帮助图示刷新线程失败（图示退化为请求期懒重建）", exc_info=True)

    # FTS 索引一致性后台校验（需求 0170）：每 6h 只读校验主表 + trigram 表，
    # 发现漂移自动全量重建。校验只读、重建只改 FTS 虚拟表，不碰业务数据。
    try:
        from cndb.core.fts_refresh import start_fts_refresher

        start_fts_refresher()
    except Exception:
        logger.warning("启动 FTS 校验线程失败（索引一致性退化为手动 cndb docs fts-verify）", exc_info=True)

    # PPTX → PDF 衍生件补扫 / 缓存治理（ADR 0129 P2）：仅配置了转换器时启动，
    # 默认启动延迟 5 分钟、6 小时一轮；桌面端 / 未部署 worker 时自动跳过。
    try:
        from cndb.plugins.documents.services.preview.pptx_pdf import start_pptx_pdf_sweeper

        start_pptx_pdf_sweeper()
    except Exception:
        logger.warning("启动 PPTX PDF 补扫线程失败（PDF 预览仍可用，缓存治理退化为手动）", exc_info=True)

    yield

    try:
        from cndb.core.fts_refresh import stop_fts_refresher

        stop_fts_refresher()
    except Exception:
        logger.warning("停止 FTS 校验线程失败（忽略）", exc_info=True)

    # 关闭阶段：先停帮助图示线程（无事务），再停 PDF 补扫、快照线程、回收导入任务。
    try:
        from cndb.plugins.help.services.figures import stop_figure_refresher

        stop_figure_refresher()
    except Exception:
        logger.warning("停止帮助图示刷新线程失败（忽略）", exc_info=True)

    try:
        from cndb.plugins.documents.services.preview.pptx_pdf import stop_pptx_pdf_sweeper

        stop_pptx_pdf_sweeper()
    except Exception:
        logger.warning("停止 PPTX PDF 补扫线程失败（忽略）", exc_info=True)

    # 关闭阶段：先停后台刷新线程，再回收导入任务（两者都可能有未完成的事务）。
    try:
        from cndb.core.storage_refresh import stop_storage_refresher

        stop_storage_refresher()
    except Exception:
        logger.warning("停止存储用量快照刷新线程失败（忽略）", exc_info=True)

    # 关闭阶段：把仍在"进行中"的导入任务标记为中断。
    # 部署/重启会重建容器并杀掉进程内后台线程；任务行若不管就永远停在"运行中 5%"，
    # 前端只按 status 展示 → 用户看到"卡住且无报错"。进程退出前给出明确结论。
    try:
        from cndb.core.database import SessionLocal
        from cndb.plugins.tables.services.importing.import_tasks import reclaim_interrupted_tasks

        session = SessionLocal()
        try:
            aborted = reclaim_interrupted_tasks(session, stall_threshold=0)
            if aborted:
                logger.warning("关闭时标记 %d 个被中断的导入任务为失败（服务重启）", aborted)
        finally:
            session.close()
    except Exception:
        logger.warning("关闭时回收导入任务失败（忽略）", exc_info=True)


app = FastAPIOffline(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    description="cndb - FastAPI + SQLAlchemy + Plugin 架构脚手架",
    lifespan=lifespan,
)


# ── 启动时自动发现并挂载插件（模块加载时执行，避免依赖 TestClient lifespan）──
if settings.PLUGINS_AUTO_DISCOVER:  # pragma: no cover - 配置开关
    plugin_registry.discover_and_load()
plugin_registry.mount_routes(app)

# documents 插件公开路由（分享链接匿名访问）
app.include_router(documents_public_router)

# 系统管理级路由（backup/restore/info）— 需 superuser 权限
register_system_routes(app)
# 统一事件流（/api/v1/admin/events，超管或审计管理员可读）
register_event_routes(app)


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 协商式压缩（ADR 0220，注册在 CORS 之后成为最外层）：
# - 客户端支持 br 且服务端可用 → brotli **q5**（实测比 gzip-6 更小且更快）；
# - 否则 → gzip（与替换前的 GZipMiddleware 行为逐字节等价，见 ADR I1）；
# - 1 KiB 以下小响应与已压缩格式（图片 / 字体 / pdf / zip）不压缩；
# - `/assets/` 交给 BrotliStaticMiddleware（构建期已预压缩 q11），这里跳过，
#   避免预压缩产物再被 gzip 一层。
# - **`/scene/` 不能排除**（2026-12-06 实测）：它没有独立 StaticFiles 挂载，
#   走 SPA fallback 的 FileResponse。若排除在此，既不压缩、预压缩中间件又只在
#   客户端接受 br 时才生效 —— 结果是 gzip 客户端拿到 **1371 KiB 裸文件**。
#   这里的中间件已能识别「响应带 Content-Encoding 就透传」，所以 `br` 产物不会被
#   二次压缩，其余自然回落 gzip。
app.add_middleware(
    NegotiatedCompressionMiddleware,
    minimum_size=1024,
    excluded_paths=("/assets/",),
)

# 静态资源 Brotli 预压缩（ADR 0220 P1）：比压缩中间件**更内层**，先于压缩判定
# `/assets/*` 是否有 `.br` 变体。加在压缩之后 = 更内层，因为 Starlette 的
# `add_middleware` 是「后加的在外层」——这里要的是「先被问到」，所以放在压缩之后。
app.add_middleware(
    BrotliStaticMiddleware,
    static_root=Path(__file__).resolve().parent / "static",
)


@app.get("/api/health", tags=["framework"])
def health_check() -> dict[str, object]:
    """框架级健康检查（liveness：仅表明进程存活，不探测依赖）."""
    return {"status": "ok", "version": settings.APP_VERSION, "app": settings.APP_NAME}


@app.get("/api/health/ready", tags=["framework"])
def health_ready() -> JSONResponse:
    """就绪探测（readiness）：探测 DB 可达性与迁移状态.

    DB 不可达返回 503（部署层可据此摘除实例）；alembic_version 缺失
    仅在 payload 中标注 migration_current=null，不影响就绪判定。
    """
    from cndb.core.database import db_readiness

    snapshot = db_readiness()
    # 运行时形态（ADR 0218 P0）：workers / singleton_state 只作诊断，
    # **不参与就绪判定** —— 多 worker 是「受限」而不是「不健康」。
    try:
        from cndb.core.runtime_mode import degraded_components, singleton_state, worker_count

        snapshot = {
            **snapshot,
            "workers": worker_count(),
            "singleton_state": singleton_state(),
            # H86：如实列出「按设计每 worker 一份」的组件（缓存 / 慢查询聚合）。
            # 多 worker 下为空即等于宣称全部已共享，会让排障者误判。
            "degraded_components": degraded_components(),
        }
    except Exception:  # pragma: no cover - 诊断字段失败不影响就绪
        logger.debug("读取运行时形态失败", exc_info=True)
    if not snapshot["db"]:
        return JSONResponse(
            status_code=503,
            content={"status": "unready", "version": settings.APP_VERSION, **snapshot},
        )
    return JSONResponse(
        status_code=200,
        content={"status": "ok", "version": settings.APP_VERSION, **snapshot},
    )


# ── 统一错误契约（core/errors.py）─────────────────────────────────


@app.exception_handler(CndbError)
async def _cndb_error_handler(request: Request, exc: CndbError) -> Response:
    """业务异常 → 统一错误响应体 ``{"detail", "code"}``.

    服务层抛出的 CndbError 族在此统一映射，路由层无需逐个 try/except。
    """
    logger.warning(
        "业务异常 [%s] %s %s: %s (context=%s)",
        exc.code,
        request.method,
        request.url.path,
        exc.detail,
        exc.context,
    )
    headers: dict[str, str] = {}
    # 限流响应带 Retry-After，客户端可据此退避重试
    retry_after = getattr(exc, "retry_after", None)
    if retry_after is not None:
        headers["Retry-After"] = str(int(retry_after))
    return JSONResponse(status_code=exc.status_code, content=exc.to_payload(), headers=headers or None)


@app.exception_handler(Exception)
async def _unhandled_error_handler(request: Request, exc: Exception) -> Response:
    """未捕获异常 → 500 统一响应体 + 完整堆栈日志.

    注意：ServerErrorMiddleware 发送本响应后仍会重抛异常（由 uvicorn 记录），
    本 handler 的职责是保证客户端拿到统一 JSON 形状而非空白 500。
    """
    request_id = get_request_id() or str(getattr(request.state, "request_id", "") or "")
    logger.exception("未处理异常 %s %s request_id=%s: %s", request.method, request.url.path, request_id, exc)
    # 面向调用方的信息：DEBUG 下直接给出异常类型与消息（本地排障）；
    # 生产只给 request_id，用户报障时可凭它检索服务端日志定位完整堆栈，不泄露内部细节。
    if settings.DEBUG:
        detail = f"内部服务器错误（{type(exc).__name__}: {exc}）"
    else:
        detail = f"内部服务器错误（request_id={request_id}）" if request_id else "内部服务器错误"
    return JSONResponse(
        status_code=500,
        content={"detail": detail, "code": "internal_error"},
    )


@app.get("/api/plugins", tags=["framework"])
def list_plugins() -> dict[str, object]:
    """获取已加载插件列表."""
    return {"plugins": plugin_registry.get_plugin_info_list()}


@app.get("/api/navigation", tags=["framework"])
def get_navigation() -> dict[str, object]:
    """汇总所有插件注册的侧边栏导航项."""
    return {"navigation": plugin_registry.get_all_navigation()}


# ── 前端静态资源（Vite build 产物挂 src/cndb/static/）─────────────
from collections.abc import Awaitable, Callable  # noqa: E402

from starlette.requests import Request  # noqa: E402
from starlette.responses import Response  # noqa: E402

# 白板沙箱子应用产物的 URL 前缀与 CORS 头（ADR 0203 D7 / P2b 缺陷修复）。
SCENE_APP_PREFIX = "/scene/"
SCENE_APP_ACAO = "null"


def is_scene_app_path(path: str) -> bool:
    """是否属于白板沙箱子应用产物（``/scene/`` 下的静态资源）.

    Args:
        path: 请求路径.

    Returns:
        ``True`` 表示该请求要由 ``/scene/`` 下的静态文件承担.
    """
    return path.startswith(SCENE_APP_PREFIX)


#: 带内容 hash 的产物文件名（`chunk-foo-<8+ 位 base64url>.js` / `assets/x-<hash>.css`）。
#: 白板子应用 121 个 JS 里 120 个符合；入口 `index.js` / `index.html` 不符合。
_HASHED_ASSET_RE = re.compile(r"-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2?|svg|png|json)$")


def scene_cache_control(path: str) -> str | None:
    """`/scene/**` 的 Cache-Control（ADR 0224）；非 `/scene/` 返回 ``None``.

    白板子应用每次编辑都要在 iframe 里重新加载整个 sub-app。此前 `/scene/`
    **完全没有缓存头**，浏览器每次都重新下载入口 JS（br 后 354 KiB）并重新解析
    1371 KiB —— 这是「每次进白板都要等」的直接原因。

    分层策略（见 ADR 0224 D1）：

    - ``index.html`` / 无 hash 的入口 JS：``no-cache``（改内容名字不变，不能长缓存；
      入口若被长缓存，发版后用户仍会跑旧引擎）
    - 带内容 hash 的产物（``chunk-*-<hash>.js`` / ``assets/*-<hash>.css`` 等）：
      ``immutable`` 一年缓存
    """
    if not path.startswith(SCENE_APP_PREFIX):
        return None
    filename = path.rsplit("/", 1)[-1]
    if path.endswith(".html") or filename in ("index.js", "index.css"):
        return "no-cache, must-revalidate"
    if _HASHED_ASSET_RE.search(path):
        return "public, max-age=31536000, immutable"
    # 其余（字体清单 / 未带 hash 的小文件）：交给协商缓存，避免发版后不刷新
    return "no-cache"


def _accepts_gzip_only(request: Request) -> bool:
    """客户端接受 gzip 但不接受 br（需要走 gzip 回退）."""
    from cndb.core.compression import pick_encoding

    accept = request.headers.get("accept-encoding", "")
    return pick_encoding(accept) == "gzip"


def _gzip_unless_small(fp: Path, minimum: int = 1024) -> bytes | None:
    """把文件 gzip 后返回；太小或已压缩格式返回 ``None``（交给原样响应）."""
    import gzip

    from cndb.core.compression import is_precompressed_format

    if is_precompressed_format(str(fp), None):
        return None
    try:
        raw = fp.read_bytes()
    except OSError:
        return None
    if len(raw) < minimum:
        return None
    return gzip.compress(raw, compresslevel=6)


def _guess_media_type(fp: Path) -> str:
    import mimetypes

    guessed, _ = mimetypes.guess_type(str(fp))
    return guessed or "application/octet-stream"


def should_spa_fallback(path: str, accept_header: str) -> bool:
    """判断是否应该对 404 请求回退 index.html.

    Args:
        path: 请求路径（如 ``"/w/1/tables"``）.
        accept_header: HTTP Accept 头的值.

    Returns:
        ``True`` 表示应该回退到 index.html.
    """
    # API 路由不走前端
    if path.startswith("/api/"):
        return False
    # /assets/ 下的静态资源直接返回 404，避免把不存在的 JS chunk 回成 HTML
    if path.startswith("/assets/"):
        return False
    # 仅对浏览器页面请求回退（Accept 包含 text/html）
    return "text/html" in accept_header


_STATIC = Path(__file__).resolve().parent / "static"
_ASSETS_DIR = _STATIC / "assets"
_INDEX_HTML = _STATIC / "index.html"
# 仅当下目录结构完整时才挂载 SPA 静态资源；前端未 build 时（如 CI、纯后端测试）跳过，
# 避免 StaticFiles 构造器因目录不存在抛 RuntimeError
_SPA_READY = _STATIC.is_dir() and _ASSETS_DIR.is_dir() and _INDEX_HTML.is_file()

if _SPA_READY:  # pragma: no cover - 需要前端构建产物
    # 挂载 /assets 为独立静态目录（带 hash 的产物，可长缓存）
    app.mount("/assets", StaticFiles(directory=str(_ASSETS_DIR)), name="assets")

    @app.middleware("http")
    async def _spa_fallback(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        """SPA 路由 fallback + 缓存策略中间件.

        缓存策略：
        - index.html 及其它顶层 HTML：Cache-Control: no-cache（每次协商获取最新版本）
          原因：Vite 构建产物文件名带 hash，index.html 是唯一引用入口，必须及时刷新
        - /assets/*：Cache-Control: public, max-age=31536000, immutable
          原因：Vite 输出带内容 hash，内容永不变化，可长缓存

        fallback 逻辑：
        仅对以下条件同时满足的 404 请求回退到 index.html：
        1. 非 /api/ 开头（API 路由不走前端）
        2. 非 /assets/ 开头（不存在的 chunk 文件直接返回 404，不要回 HTML）
        3. Accept 头包含 text/html（浏览器请求页面才 fallback，JS/CSS/XHR 请求不回）
        """
        response = await call_next(request)
        path = request.url.path

        # /assets/ 下带 hash 的产物 —— 一年长缓存 + immutable
        if path.startswith("/assets/") and response.status_code == 200:
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            return response

        # HTML 页面 —— 禁止缓存，确保每次都拿到最新 index.html
        is_html_path = path == "/" or path.endswith(".html")
        if is_html_path and response.status_code == 200:
            response.headers["Cache-Control"] = "no-cache, must-revalidate"

        if response.status_code != 404:
            return response

        # 404 路径 —— 优先尝试直接命中静态文件（favicon.svg 等顶层资源）
        fp = _STATIC / path.lstrip("/")
        if fp.is_file():
            # 白板子应用（/scene/**）在这里补缓存头（ADR 0224）：它没有独立挂载，
            # 也就不会被上面的 /assets/ 分支覆盖，此前一个头都不带。
            scene_cache = scene_cache_control(path)
            headers = {"Cache-Control": scene_cache} if scene_cache else None
            # **压缩回退在 /scene/ 上不生效**（2026-12-06 实测）：本中间件是
            # `BaseHTTPMiddleware`，它直接 `return FileResponse(...)`，不经过
            # `call_next`，因此绕过了更内层的协商式压缩 —— br 客户端能命中
            # BrotliStaticMiddleware 的预压缩产物，但 **gzip 客户端会拿到
            # 1371 KiB 裸文件**（入口 JS）。这里显式给它 gzip。
            if scene_cache and _accepts_gzip_only(request):
                gz = _gzip_unless_small(fp)
                if gz is not None:
                    return Response(
                        content=gz,
                        media_type=_guess_media_type(fp),
                        headers={**(headers or {}), "Content-Encoding": "gzip", "Vary": "Accept-Encoding"},
                    )
            if headers:
                return FileResponse(str(fp), headers=headers)
            return FileResponse(str(fp))
        # 用纯函数判断是否需要 fallback
        if should_spa_fallback(path, request.headers.get("accept", "")):
            return FileResponse(
                str(_STATIC / "index.html"),
                headers={"Cache-Control": "no-cache, must-revalidate"},
            )
        return response


# 白板沙箱子应用的 CORS 头必须**无条件**注册（ADR 0203 D7）：它与前端是否已构建无关，
# 且 404 也要带头（否则浏览器把 404 报成 CORS 错误，误导排查）。
# 2026-11-30 的坑：这段原先是写在上面 ``if _SPA_READY:`` 块里的（跟着 SPA fallback 一起），
# 于是 CI 的纯后端测试环境（没有 frontend build 产物）整段不执行 → `/scene/**` 一个头都不带，
# ``tests/test_scene_app_cors.py`` 两个用例只在 CI 红、本机（static 已 build）永远绿。
@app.middleware("http")
async def _scene_app_cors(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
    """给白板沙箱子应用的静态产物补 CORS 头（ADR 0203 D7）.

    宿主 iframe 用的是 ``sandbox="allow-scripts"``（**刻意不给** ``allow-same-origin``，
    否则子应用可触达宿主同源 DOM / cookie，沙箱失效），浏览器因此把子应用放进了
    **不透明 origin**，其 ``Origin`` 头是字符串 ``"null"``。代价是里面的
    ``<script>`` 与 ``<link rel=stylesheet>`` 会按 CORS 规则加载：响应缺
    ``Access-Control-Allow-Origin`` 就被直接拦掉，白板永远打不开——这正是
    “Access to script at ... blocked by CORS policy” 这条报错的另一半原因。

    只对 ``/scene/**`` 补 ``null``（不写 ``*``）：既只覆盖“不透明 origin”这一种
    调用方，也不与 ``CORS_ORIGINS``（H36 禁 ``*``）混为一谈。该目录只有引擎代码
    与样式，不含用户数据、不读凭据。
    """
    response = await call_next(request)
    if is_scene_app_path(request.url.path):
        response.headers["Access-Control-Allow-Origin"] = SCENE_APP_ACAO
        response.headers["Vary"] = "Origin"
    return response


# ── 请求体上限（2026-12-04 健壮性加固）──────────────────────────────
# 部署侧 nginx 有 client_max_body_size，但那道闸只在走内置代理时存在：直连端口、
# 内网调用、`cndb serve` 单机模式都绕得过去。这里在应用内再挡一次，避免超大 body
# 把内存打满（上传 / 导入的合法大请求请调高 MAX_REQUEST_BODY_BYTES 与 nginx 常量）。
@app.middleware("http")
async def _limit_request_body(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
    """声明了 Content-Length 且超限时直接 413；分块传输交由各端点自己的上限校验."""
    if request.method in {"POST", "PUT", "PATCH"}:
        raw_length = request.headers.get("content-length")
        if raw_length is not None:
            try:
                length = int(raw_length)
            except ValueError:
                length = -1
            if length > settings.MAX_REQUEST_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={
                        "detail": (
                            f"请求体超过上限（{length} > {settings.MAX_REQUEST_BODY_BYTES} 字节）；"
                            "如需导入更大的文件，请联系管理员调整 MAX_REQUEST_BODY_BYTES"
                        ),
                        "code": "payload_too_large",
                    },
                )
    return await call_next(request)


# 请求观测中间件：最后注册 = 最外层，统计包含 CORS / GZip 在内的端到端耗时
# 日志级别/处理器：项目原先无 logging 配置，INFO 级访问日志不会输出（详见 observability 文档）
configure_logging()

app.add_middleware(
    RequestObservabilityMiddleware,
    slow_ms=settings.SLOW_REQUEST_MS,
    access_log=settings.ACCESS_LOG_ENABLED,
)
