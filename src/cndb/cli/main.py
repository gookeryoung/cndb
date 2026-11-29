"""cndb 命令行入口（cndb）.

子命令：
- serve              启动 uvicorn 服务器
- dev                开发模式：同时启动前后端（需源码目录）
- build              构建前后端（需源码目录）
- info               打印版本/配置/运行环境
- service            Windows 开机自启后台服务管理（enable/disable/status/stop/run）
- docs               文档数据运维（gc：外存孤儿文件体检与回收）
- views              视图运维（prune-orphans：孤儿视图体检与回收）
- llm                大模型能力运维（test / runs / prune）
- pipeline           流水线定时触发运维（tick）

实现策略：argparse 标准库（避免引入 typer/click），子命令通过函数分发。
"""

from __future__ import annotations

import argparse
import shutil
import signal
import subprocess  # nosec B404 - CLI 需管理前后端子进程，命令均来自内部常量
import sys
from contextlib import suppress
from pathlib import Path
from typing import Any

from cndb.cli.backup import backup_command
from cndb.cli.restore import restore_command
from cndb.cli.seed import seed as seed_command

# 源码根目录（仅开发命令可用；wheel 安装后不存在）
# 本文件位于 src/cndb/cli/main.py，向上四级才是仓库根（移入 cli 包后层级 +1）
ROOT_DIR = Path(__file__).resolve().parents[3]
FRONTEND_DIR = ROOT_DIR / "frontend"


def _ensure_dev_env() -> None:
    """开发命令前置检查：确认处于源码仓库."""
    if not FRONTEND_DIR.is_dir():
        print(
            "[error] 此命令需在 cndb 源码仓库内运行。\n"
            f"   未找到 frontend/ 目录（期望位置: {FRONTEND_DIR}）\n"
            "   安装版仅支持 `cndb` / `cndb serve` 启动服务器。",
            file=sys.stderr,
        )
        sys.exit(1)


def _silence_proactor_reset_noise() -> None:
    """抑制 Windows ProactorEventLoop 的连接重置噪音（gh-83580 / bpo-39010）.

    客户端强制断开（RST）后，_ProactorBasePipeTransport._call_connection_lost
    回调内的 sock.shutdown(SHUT_RDWR) 会对已重置的连接再抛
    ConnectionResetError(WinError 10054)。连接本就在关闭，属无害噪音，
    但会污染 e2e（Playwright 并发 abort 连接时高频触发）与生产日志。
    包装该回调吞掉重置类异常；非 win32 为 no-op。
    """
    if sys.platform != "win32":
        return
    from asyncio.proactor_events import _ProactorBasePipeTransport

    # 私有属性未进 typeshed stubs，经 Any 动态读写绕过静态检查
    transport_cls: Any = _ProactorBasePipeTransport
    original = transport_cls._call_connection_lost

    def _quiet_call_connection_lost(self: Any, exc: BaseException | None) -> None:
        try:  # noqa: SIM105
            original(self, exc)
        except (ConnectionResetError, ConnectionAbortedError):
            # 对端已强制断开，连接本就在关闭，无需上抛
            pass

    transport_cls._call_connection_lost = _quiet_call_connection_lost


def _lan_ip() -> str:
    """探测本机局域网 IP（仅用于启动提示展示，不影响实际绑定地址）."""
    import socket

    with suppress(OSError), socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect(("10.255.255.255", 1))
        return str(s.getsockname()[0])
    with suppress(OSError):
        return socket.gethostbyname(socket.gethostname())
    return "127.0.0.1"


def _display_host(host: str) -> str:
    """0.0.0.0 绑定时提示用局域网 IP，其余原样返回."""
    return _lan_ip() if host == "0.0.0.0" else host


def serve(args: argparse.Namespace) -> None:
    """启动 uvicorn 服务器（生产可用，不依赖源码目录）.

    单机模式（``--local`` 或环境变量 LOCAL_MODE/CNDB_LOCAL_MODE 开启）：
    host 未显式指定时绑定 127.0.0.1，且强制回环校验——非回环地址拒绝
    启动（安全不变量：单机免登录与局域网暴露互斥）。
    """
    try:
        import uvicorn
    except ImportError:
        print("[error] uvicorn 未安装，请执行 `uv sync`", file=sys.stderr)
        sys.exit(1)

    from cndb.core.config import settings

    local_requested = bool(getattr(args, "local", False)) or settings.LOCAL_MODE
    host = args.host or ("127.0.0.1" if local_requested else "0.0.0.0")

    if local_requested:
        if host not in ("127.0.0.1", "localhost", "::1"):
            print(
                f"[error] 单机模式仅允许本机访问，拒绝绑定 {host}。\n"
                "        单机模式免登录（自动以内置本地用户操作），暴露到局域网\n"
                "        等同于向全网开放超管权限。请去掉 --host 或改用 127.0.0.1。",
                file=sys.stderr,
            )
            sys.exit(1)
        # uvicorn.run 以字符串导入 cndb.app:app，共享本进程 settings 单例
        settings.LOCAL_MODE = True
        print("[run] 单机模式：127.0.0.1 免登录（仅本机可访问）")

    _silence_proactor_reset_noise()
    if host == "0.0.0.0":
        print(f"[run] 局域网可访问: http://{_lan_ip()}:{args.port}")
    uvicorn.run(
        "cndb.app:app",
        host=host,
        port=args.port,
        reload=args.reload,
        workers=1 if args.reload else args.workers,
    )


def dev(args: argparse.Namespace) -> None:
    """同时启动前后端开发服务器（需源码目录）."""
    _ensure_dev_env()
    processes: list[subprocess.Popen[Any]] = []

    def _cleanup(_sig=None, _frame=None):
        for p in processes:
            if sys.platform == "win32":
                _ = subprocess.run(
                    ["taskkill", "/T", "/F", "/PID", str(p.pid)],  # nosec - 命令来自内部常量
                    capture_output=True,
                    check=False,
                )
            else:
                p.terminate()  # pragma: no cover - POSIX 分支
        sys.exit(0)

    _ = signal.signal(signal.SIGINT, _cleanup)
    if sys.platform == "win32":
        _ = signal.signal(signal.SIGBREAK, _cleanup)

    backend_port = args.port
    frontend_port = 5173

    print(f"[run] 启动后端服务 (port {backend_port})...")
    backend = subprocess.Popen(
        [  # nosec - 命令来自内部常量
            sys.executable,
            "-m",
            "uvicorn",
            "cndb.app:app",
            "--host",
            args.host,
            "--port",
            str(backend_port),
            "--reload",
        ],
        cwd=ROOT_DIR,
    )
    processes.append(backend)

    print(f"[run] 启动前端开发服务器 (port {frontend_port})...")
    frontend_kwargs: dict[str, Any] = {"cwd": FRONTEND_DIR}
    if sys.platform == "win32":
        frontend_kwargs["shell"] = True
        frontend_kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
        frontend_cmd = f"npx vite --host {args.host} --port {frontend_port}"
    else:
        frontend_cmd = ["npx", "vite", "--host", args.host, "--port", str(frontend_port)]
    frontend = subprocess.Popen(frontend_cmd, **frontend_kwargs)  # nosec - 命令来自内部常量
    processes.append(frontend)

    print()
    print(f"  后端:   http://{_display_host(args.host)}:{backend_port}")
    print(f"  前端:   http://{_display_host(args.host)}:{frontend_port}")
    print(f"  API文档: http://{_display_host(args.host)}:{backend_port}/docs")
    print()
    print("按 Ctrl+C 停止所有服务")

    try:
        backend.wait()
    except KeyboardInterrupt:
        _cleanup()


def build(_args: argparse.Namespace) -> None:
    """构建前后端（需源码目录）."""
    _ensure_dev_env()
    print("[build] 构建前端...")
    cmd = ["npm", "run", "build"]
    if sys.platform == "win32":
        result = subprocess.run(cmd, cwd=FRONTEND_DIR, check=False, shell=True)  # nosec - 命令来自内部常量
    else:
        result = subprocess.run(cmd, cwd=FRONTEND_DIR, check=False)  # nosec - 命令来自内部常量
    if result.returncode != 0:
        print("[error] 前端构建失败")
        sys.exit(result.returncode)
    print("[ok] 前端构建完成 → frontend/dist")

    # 同步到 src/cndb/static/（供 wheel 打包和服务端 SPA 使用）
    dist_dir = FRONTEND_DIR / "dist"
    static_dir = ROOT_DIR / "src" / "cndb" / "static"
    if dist_dir.is_dir():
        if static_dir.exists():
            shutil.rmtree(static_dir)
        shutil.copytree(dist_dir, static_dir)
        print(f"[ok] 前端产物已同步 → {static_dir.relative_to(ROOT_DIR)}")

    print()
    print("[ok] 全部构建完成！")


def _configure_console_encoding() -> None:
    """入口级控制台编码兜底：Windows 默认 cp1252 无法编码盒子绘制/Emoji 字符.

    Python 3.7+ 可用 ``sys.stdout.reconfigure`` 重设为 UTF-8 + replace 兜底，
    让后续任何 ``print`` 都不会因不可编码字符中断主流程。
    reconfigure 在部分 frozen/嵌入式环境可能失败，用 try/except 静默降级。
    """
    if sys.platform != "win32":
        return
    for stream in (sys.stdout, sys.stderr):
        with suppress(Exception):
            stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]


def info_command() -> int:
    """打印版本/配置/运行环境."""
    import platform

    from cndb.core.config import BASE_DIR, DATA_DIR, _is_frozen, settings

    print(f"{settings.APP_NAME}  v{settings.APP_VERSION}")
    print("-" * 40)
    print(f"  Python:       {sys.version}")
    print(f"  Platform:     {platform.platform()}")
    print(f"  Frozen:       {_is_frozen()}")
    print(f"  BASE_DIR:     {BASE_DIR}")
    print(f"  DATA_DIR:     {DATA_DIR}")
    print(f"  |- config:    {settings.CONFIG_DIR}")
    print(f"  |- data:      {settings.DATABASE_DIR}")
    print(f"  |- uploads:   {settings.UPLOAD_DIR}")
    print(f"  |- plugins:   {settings.PLUGINS_DIR}")
    print(f"  |- backups:   {settings.BACKUP_DIR}")
    print(f"  |- cache:     {settings.CACHE_DIR}")
    print(f"  `- logs:      {settings.LOG_DIR}")
    print(f"  DEBUG:        {settings.DEBUG}")
    print(f"  DATABASE_URL: {settings.DATABASE_URL}")
    print(f"  API_PREFIX:   {settings.API_V1_PREFIX}")
    print(f"  AUTH_ENABLED: {settings.AUTH_ENABLED}")
    print(f"  SYSLIB:       {sys.executable}")
    return 0


def main() -> None:
    """cndb CLI 入口."""
    _configure_console_encoding()
    parser = argparse.ArgumentParser(
        prog="cndb",
        description="cndb - FastAPI + SQLAlchemy + Plugin 架构脚手架",
    )
    sub = parser.add_subparsers(dest="command")

    p_serve = sub.add_parser("serve", help="启动 uvicorn 服务器")
    p_serve.add_argument("--host", default=None, help="绑定地址（默认 0.0.0.0；--local 时默认 127.0.0.1）")
    p_serve.add_argument("--port", type=int, default=8000)
    p_serve.add_argument("--reload", action="store_true")
    p_serve.add_argument("--workers", type=int, default=1)
    p_serve.add_argument(
        "--local",
        action="store_true",
        help="单机模式：免登录（内置本地用户）+ 仅本机访问（强制回环绑定）",
    )

    p_dev = sub.add_parser("dev", help="开发模式：同时启动前后端")
    p_dev.add_argument("--host", default="0.0.0.0", help="绑定地址（默认 0.0.0.0 允许局域网访问）")
    p_dev.add_argument("--port", type=int, default=8772, help="后端端口（默认 8772，与 Vite 代理对齐）")

    sub.add_parser("build", help="构建前后端（需源码目录）")
    sub.add_parser("info", help="打印版本/配置/运行环境")
    p_seed = sub.add_parser("seed", help="向数据库注入开发 / e2e 演示数据（会重建库）")
    p_seed.add_argument(
        "--force",
        action="store_true",
        help="目标库已有用户或工作区时仍强制重建（会清空数据；仅开发环境使用）",
    )

    # backup 子命令
    p_backup = sub.add_parser("backup", help="备份数据库和附件（输出到 .tar.gz 归档或文件夹）")
    p_backup.add_argument(
        "-o",
        "--output",
        help="输出路径 — .tar.gz 文件（归档）或文件夹（目录模式，需配合 --dir）."
        " 默认 cndb-backup-<软件版本>-v<数据库格式版本>-<timestamp>.tar.gz",
    )
    p_backup.add_argument(
        "--dir",
        action="store_true",
        help="目录模式：将备份内容直接输出到文件夹（manifest.json + data/ + uploads/），不做压缩",
    )
    p_backup.add_argument(
        "--mode",
        choices=["auto", "native", "sqlalchemy"],
        default="auto",
        help="备份模式：auto=SQLite 用 native 其他用 sqlalchemy；native 直接复制 db 文件最快；sqlalchemy 跨数据库兼容",
    )
    p_backup.add_argument(
        "--no-uploads",
        action="store_true",
        help="不包含 uploads 目录的附件文件（仅备份数据库）",
    )
    p_backup.add_argument(
        "--no-fallback",
        action="store_true",
        help="native 模式不内嵌 sqlalchemy 兜底导出（减小归档体积；关闭后旧版程序无法降级恢复该备份）",
    )

    # restore 子命令
    p_restore = sub.add_parser("restore", help="从 .tar.gz 归档或文件夹恢复数据（自动识别源类型）")
    p_restore.add_argument(
        "archive",
        help="备份源路径 — .tar.gz 归档文件或包含 manifest.json 的文件夹",
    )
    p_restore.add_argument(
        "--force",
        action="store_true",
        help="强制覆盖已有数据（默认拒绝有数据的目标库）",
    )
    p_restore.add_argument(
        "--dry-run",
        action="store_true",
        help="仅检查备份源完整性并预览内容，不实际恢复",
    )
    p_restore.add_argument(
        "--mode",
        choices=["native", "sqlalchemy"],
        default=None,
        help="覆盖恢复模式：默认按备份标记分支；备份 schema 新于当前程序时可用 sqlalchemy 按 dump.json 交集导入降级恢复",
    )

    # users 子命令组
    from cndb.cli.users import register_users_subparser

    register_users_subparser(sub)

    # service 子命令组（Windows 开机自启后台服务）
    from cndb.cli.service import register_service_subparser

    register_service_subparser(sub)

    # docs 子命令组（文档数据运维：外存孤儿文件体检与回收）
    from cndb.cli.docs import register_docs_subparser

    register_docs_subparser(sub)

    # files 子命令组（附件运维：内容指纹补算 —— ADR 0201 C8）
    from cndb.cli.files import register_files_subparser

    register_files_subparser(sub)

    # views 子命令组（视图运维：孤儿视图体检与回收 —— ADR 0003 D3 的唯一清理出口）
    from cndb.cli.views import register_views_subparser

    register_views_subparser(sub)

    # tables 子命令组（行回收站保留期清理 —— ADR 0139 C5）
    from cndb.cli.tables import register_tables_subparser

    register_tables_subparser(sub)

    # sync 子命令组（数据同步：list / run / tick / preview —— ADR 0006 M2）
    from cndb.cli.sync import register_sync_subparser

    register_sync_subparser(sub)

    # llm 子命令组（大模型运维：test / runs / prune —— ADR 0020 P3）
    from cndb.cli.llm import register_llm_subparser

    register_llm_subparser(sub)

    # pipeline 子命令组（流水线定时触发：tick —— ADR 0076 P2）
    from cndb.cli.pipeline import register_pipeline_subparser

    register_pipeline_subparser(sub)

    # link 子命令组（工作区链接到期回收：sweep —— ADR 0154 D10）
    from cndb.cli.link import register_link_subparser

    register_link_subparser(sub)

    # design-refactor 子命令（旧设计拆分重构：ADR 0086 P1）
    from cndb.cli.design import register_design_subparser

    register_design_subparser(sub)

    # lookup 子命令组（lookup 冗余列回填 —— ADR 0131）
    from cndb.cli.lookup import register_lookup_subparser

    register_lookup_subparser(sub)

    args = parser.parse_args()

    if args.command is None:
        args.host = "0.0.0.0"
        args.port = 8000
        args.reload = False
        args.workers = 1
        args.local = False
        serve(args)
        return

    if args.command == "serve":
        serve(args)
    elif args.command == "dev":
        dev(args)
    elif args.command == "build":
        build(args)
    elif args.command == "seed":
        seed_command(args)
    elif args.command == "backup":
        backup_command(args)
    elif args.command == "restore":
        restore_command(args)
    elif args.command == "info":
        sys.exit(info_command())
    elif args.command == "users":
        from cndb.cli.users import users_command

        users_command(args)
    elif args.command == "service":
        from cndb.cli.service import service_command

        service_command(args)
    elif args.command == "docs":
        from cndb.cli.docs import docs_command

        docs_command(args)
    elif args.command == "files":
        from cndb.cli.files import files_command

        files_command(args)
    elif args.command == "views":
        from cndb.cli.views import views_command

        views_command(args)
    elif args.command == "tables":
        from cndb.cli.tables import tables_command

        tables_command(args)
    elif args.command == "sync":
        from cndb.cli.sync import sync_command

        sync_command(args)
    elif args.command == "llm":
        from cndb.cli.llm import llm_command

        llm_command(args)
    elif args.command == "pipeline":
        from cndb.cli.pipeline import pipeline_command

        pipeline_command(args)
    elif args.command == "link":
        from cndb.cli.link import link_command

        link_command(args)
    elif args.command == "design-refactor":
        from cndb.cli.design import design_command

        design_command(args)
    elif args.command == "lookup":
        from cndb.cli.lookup import lookup_command

        lookup_command(args)
    else:
        parser.print_help()  # pragma: no cover - argparse 默认分支
        sys.exit(1)


if __name__ == "__main__":
    main()
