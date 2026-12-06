"""cndb 应用配置.

基于 pydantic-settings，支持从环境变量和 .env 文件加载。
所有字段均可通过环境变量覆盖（自动转换为大写+下划线风格）。

路径约定：
- BASE_DIR：代码/静态资源目录（只读），定位 pyproject.toml 或 alembic.ini。
- HOME_DIR: 用户主目录（~），全局持久化数据根目录。
- DATA_DIR：用户可写数据根目录（统一为 ~/.cndb）。
  支持通过环境变量 CNDB_DATA_DIR 整体覆盖（e2e 测试与用户数据隔离等场景），
  覆盖后其下所有子目录与默认 DATABASE_URL 一并切换。
  下分子目录职责：
  - CONFIG_DIR:  配置文件（.env 等）
  - DATABASE_DIR: SQLite 数据库文件
  - UPLOAD_DIR:  用户上传的附件（按 workspace_id 隔离）
  - PLUGINS_DIR: 插件自动发现目录
  - BACKUP_DIR:  备份归档默认输出目录
  - CACHE_DIR:   运行时缓存（临时文件、API 响应缓存等）
  - LOG_DIR:     日志文件
- STATIC_DIR:  前端静态资源（只读，指向包内 cndb/static）
"""

from __future__ import annotations

import importlib.metadata
import os
from pathlib import Path

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings


def _find_project_root() -> Path:
    """从当前文件向上递归查找项目根目录.

    场景兼容：
    - 开发 editable install：src layout → 找到 pyproject.toml
    - wheel 安装：site-packages/cndb → 找不到 pyproject.toml，兜底到包父目录
    - fspack 打包：dist/src/src/cndb/core/ → 找不到 pyproject.toml，
      向上找 dist/src/（那里有 alembic.ini）
    """
    here = Path(__file__).resolve().parent
    for candidate in (here, *here.parents):
        if (candidate / "pyproject.toml").is_file():
            return candidate
    # 兜底策略：向上找第一个包含 alembic.ini 的目录
    # fspack 打包后 dist/src/ 会命中；wheel 安装时回退到 here.parent.parent
    for candidate in (here, *here.parents):
        if (candidate / "alembic.ini").is_file():
            return candidate
    return here.parent.parent


def _is_frozen() -> bool:
    """检测是否处于打包安装模式（非开发模式）.

    判断依据：BASE_DIR 下没有 pyproject.toml。
    - 开发模式：有 pyproject.toml → False
    - 打包安装（fspack/wheel）：无 pyproject.toml → True
    """
    return not (BASE_DIR / "pyproject.toml").is_file()


# ── 路径常量 ──────────────────────────────────────────────────

BASE_DIR = _find_project_root()
HOME_DIR = Path.home()

# cndb 包自身所在目录（core/ 的上一级）。与 BASE_DIR 语义不同：
# BASE_DIR 指向"项目根"（pyproject.toml / alembic.ini 所在处），
# _PACKAGE_DIR 指向"包目录"，静态资源永远随包分发，不随项目根移动。
_PACKAGE_DIR = Path(__file__).resolve().parent.parent

# 统一的用户数据根目录（跨平台一致，不再区分开发/打包模式）。
# 环境变量 CNDB_DATA_DIR 可整体覆盖（e2e 隔离等场景），子目录与默认
# DATABASE_URL 均由此派生，保证数据库/上传/日志等一并切换。
DATA_DIR = Path(os.environ.get("CNDB_DATA_DIR") or (HOME_DIR / ".cndb"))

# 子目录
CONFIG_DIR = DATA_DIR / "config"
DATABASE_DIR = DATA_DIR / "data"
UPLOAD_DIR = DATA_DIR / "uploads"
PLUGINS_DIR = DATA_DIR / "plugins"
BACKUP_DIR = DATA_DIR / "backups"
CACHE_DIR = DATA_DIR / "cache"
LOG_DIR = DATA_DIR / "logs"

# 只读静态资源（前端打包产物）
#
# 必须从包目录（cndb/）推导，不能用 BASE_DIR：
#   - 开发模式：src/cndb/static
#   - wheel 安装：site-packages/cndb/static
#   - fspack 打包：dist/src/src/cndb/static
# BASE_DIR 在 wheel 模式下会被 _find_project_root() 兜底解析成 site-packages，
# 导致 STATIC_DIR 指向不存在的 site-packages/static（真实文件在其下的 cndb/ 里）。
# 该常量是 settings 的对外配置项，也是 CI 冒烟检查的断言对象 ——
# 解析错误会让"前端产物已打进 wheel"的校验变成假通过。
#
# 与 app.py 的 _STATIC、gui/checks.py 的 APP_STATIC_DIR 保持同一算法。
STATIC_DIR = _PACKAGE_DIR / "static"

# 首次启动时自动创建必要的可写目录（打包模式 / 开发模式均需创建）
for _d in (DATA_DIR, CONFIG_DIR, DATABASE_DIR, UPLOAD_DIR, PLUGINS_DIR, BACKUP_DIR, CACHE_DIR, LOG_DIR):
    _d.mkdir(parents=True, exist_ok=True)


def _get_version() -> str:
    """解析应用版本号.

    优先从 importlib.metadata 读取已安装分发的元数据（wheel / editable install
    的真实版本）；打包运行（fspack/Nuitka）未随包分发 ``cndb-*.dist-info``，
    该查询必然抛 PackageNotFoundError，此时回退到包内常量 ``cndb.__version__``
    ——它与 pyproject.toml 由 bump-my-version 同步维护，随源码/字节码一起分发。

    回归背景：旧实现在此处回退到硬编码占位串 ``"0.1.0.dev"``，于是打包版
    GUI 标题 / ``cndb info`` / ``/api/v1/system/about`` 一律报 0.1.0，
    与实际版本（0.4.9）不符。
    """
    try:
        return importlib.metadata.version("cndb")
    except importlib.metadata.PackageNotFoundError:
        import cndb

        return cndb.__version__


class Settings(BaseSettings):
    """应用配置，支持从环境变量和 .env 文件加载.

    所有字段均可通过环境变量覆盖，环境变量名 = 字段名的大写形式。
    例如：`DEBUG=false` 可覆盖默认值。

    路径约定：
    - BASE_DIR（代码/静态资源）→ 只读，指向 pyproject.toml / alembic.ini 所在目录
    - DATA_DIR（用户数据根）→ 可写，统一为 ~/.cndb
    - CONFIG_DIR / DATABASE_DIR / UPLOAD_DIR / PLUGINS_DIR / BACKUP_DIR / CACHE_DIR / LOG_DIR
      → 均为 DATA_DIR 的子目录，启动时自动创建
    - STATIC_DIR（前端静态资源）→ 只读，指向包内 cndb/static（随包分发）
    """

    APP_NAME: str = "晶格协同"
    APP_VERSION: str = _get_version()
    DEBUG: bool = True

    # 数据库配置（默认 SQLite，迁移到生产时可替换为 PostgreSQL/MySQL）
    # 同时接受 DATABASE_URL 与 CNDATABASE_URL 两种环境变量名。
    # 原因：compose / .env 模板 / 部署文档统一用 CNDB_ 前缀（与 CNDB_DATA_DIR 一致），
    # 而 pydantic-settings 默认按字段名取变量，只认 DATABASE_URL。
    # 若不加此alias，CNDATABASE_URL 会被静默忽略 —— 容器照常启动但始终连 SQLite，
    # 且日志无任何异常，属最难排查的一类配置陷阱。
    DATABASE_URL: str = Field(
        default=f"sqlite:///{DATABASE_DIR / 'cndb.db'}",
        validation_alias=AliasChoices("DATABASE_URL", "CNDATABASE_URL"),
        description="数据库连接串；CNDATABASE_URL 为兼容别名",
    )

    # CORS 配置（开发期放开 Vite 默认端口）
    CORS_ORIGINS: list[str] = [
        "http://localhost:5173",
        "http://localhost:3000",
        "http://localhost:8000",
    ]

    # 会话 / 授权生命周期：
    # - JWT_REFRESH_EXPIRE_DAYS：刷新令牌有效期（天）
    # - LOGIN_MAX_FAILURES / LOGIN_WINDOW_SECONDS：登录失败限流（进程内滑窗，单机足够）
    JWT_REFRESH_EXPIRE_DAYS: int = 30
    LOGIN_MAX_FAILURES: int = 5
    LOGIN_WINDOW_SECONDS: int = 300

    # ── 微信登录（ADR 0216）─────────────────────────────────
    # 走开放平台「网站应用」扫码授权；三项任一为空 = 功能整体关闭（端点 501、前端不渲染入口）。
    # WECHAT_REDIRECT_URI 必须与开放平台后台登记的地址**完全一致**（含协议与路径），
    # 否则换码会返回 401 且错误信息不可读。
    WECHAT_APP_ID: str = ""
    WECHAT_APP_SECRET: str = ""
    WECHAT_REDIRECT_URI: str = ""
    # 未绑定的微信是否允许自动建号：默认关闭（企业内网「陌生扫码即得账号」是安全事件，ADR 0216 D3）
    WECHAT_AUTO_REGISTER: bool = False
    # state 有效期（秒）：一次性、落库（ADR 0216 D6）
    WECHAT_STATE_TTL_SECONDS: int = 600
    # 换码节流：同一 IP 每分钟最多换码次数（防 code 爆破；与密码限流互不影响）
    WECHAT_EXCHANGE_MAX_PER_MINUTE: int = 20

    # 导入任务单阶段超时（秒）：解析/校验/执行任一阶段超时即判失败并给出可读原因，
    # 避免"进度卡在 5% 且无报错"（历史上 WPS 导出文件的虚假行范围会触发）
    IMPORT_TASK_TIMEOUT_SECONDS: int = 600

    # 数据分析单次扫描行数上限（保护内存）：超出即 truncated，统计只覆盖扫到的行。
    # 时序表建议配合请求里的 filters（时间区间 / 标的等值）缩小扫描面，而不是直接调大这个值。
    ANALYTICS_MAX_SCAN_ROWS: int = 20000

    # 数据表 lookup 过滤 / 排序的内存回退扫描上限（保护内存，见 ADR 0046）。
    # lookup 没有物理列，含它的过滤 / 排序只能在 attach 后内存求值；基础条件命中行数
    # 超上限即 400。默认 20000；调大会线性放大单请求内存（整表 dict + attach 结果），
    # 非正整数视为未配置，回退默认值。
    TABLES_LOOKUP_SCAN_LIMIT: int = 20000

    # lookup 冗余列（ADR 0131）：写入时在持有 lookup 字段的物理表上维护
    # ``_lk_<db_column>`` / ``_lk_<db_column>_first`` / ``_lk_<db_column>_max``，
    # 使 lookup 过滤 / 排序 / 计数 / 分页可直接下推 SQL，不再整表 attach。
    # 关闭后回退旧的内存回退路径（受 TABLES_LOOKUP_SCAN_LIMIT 约束），仅用于回滚。
    LOOKUP_COLUMNS_ENABLED: bool = True
    # 回填历史数据时每批处理的行数（`cndb lookup-backfill` / 迁移复用）
    LOOKUP_BACKFILL_BATCH_SIZE: int = 1000

    # 观测（core/observability.py）：
    # - ACCESS_LOG_ENABLED：是否记录每请求访问日志（慢请求无论开关都会记录）
    # - SLOW_REQUEST_MS：超过该耗时的请求按 WARNING 记录并标注 slow=true
    # - SLOW_QUERY_MS：超过该耗时的 SQL 按 WARNING 记录（只记语句，不记参数）
    ACCESS_LOG_ENABLED: bool = True
    SLOW_REQUEST_MS: int = 500
    SLOW_QUERY_MS: int = 200
    # 日志格式：text（默认，本地 / CI 可读）| json（生产容器，便于采集器按字段过滤）。
    # 只影响 cndb 命名空间的 handler，pytest caplog 与既有断言不受影响。
    LOG_FORMAT: str = "text"
    # 请求体上限（字节，默认 64 MiB）：超限直接 413，不读入内存。
    # 与部署侧 nginx 的 client_max_body_size（512m）是两道闸：nginx 挡在边缘，
    # 这一道挡在应用内（直连端口 / 内网调用绕过 nginx 时仍然生效）。
    # 导入大文件的场景请同时抬高这里的值与 nginx 常量。
    MAX_REQUEST_BODY_BYTES: int = 64 * 1024 * 1024

    # ── 并发模型（ADR 0218）────────────────────────────────
    # 多 worker 的唯一闸门：默认 False，= True 表示「已知代价并接受」（启动期
    # 自检据此从 WARNING 升级为「已授权」措辞；两种情况都不阻断启动）。
    # 只抬 --workers 而不设本开关时，自检会明确提示这是误操作。
    ALLOW_MULTI_WORKER: bool = Field(
        default=False,
        validation_alias=AliasChoices("CNDB_ALLOW_MULTI_WORKER", "ALLOW_MULTI_WORKER"),
        description="显式授权多 worker（多 worker 会让进程内缓存 / 限流 / 后台任务降级）",
    )
    # 长任务处理形态（ADR 0218 D5）：inline（默认，请求内执行）| defer（外置执行）。
    # defer 需要同时配置 LONG_TASK_ENDPOINT，否则启动期自检发现并回落 inline。
    LONG_TASK_MODE: str = "inline"
    LONG_TASK_ENDPOINT: str = ""

    # ── 物理表索引上限（ADR 0219）──────────────────────────
    # 动态表的索引按「首次用到」自动创建（视图排序 / 数据源幂等键 / lookup 冗余列）。
    # 三类索引成本结构不同，因此各有上限；总数再有硬上限兜底，防止「每加一个同步
    # 任务就多一个索引」把写入拖慢。超出时按「最近未使用」淘汰，lookup 索引不参与。
    TABLE_MAX_INDEXES: int = 12
    MATCH_KEYS_INDEX_LIMIT: int = 6
    SORT_INDEX_LIMIT: int = 3
    # 过滤字段索引（ADR 0221）：用户**实际用过**的过滤条件按需建索引。只在能下推的
    # op 上建（= / 范围 / in / between），LIKE 系实测建了也用不上故排除。
    # 行数低于阈值的表不建（小表全扫本来就快），上限与 LRU 淘汰复用上面的机制。
    FILTER_INDEX_ENABLED: bool = True
    FILTER_INDEX_MIN_ROWS: int = 5000
    FILTER_INDEX_LIMIT: int = 4

    # ── 大模型能力平台（ADR 0020 P0）─────────────────────────
    # 单用户每分钟调用上限（进程内滑窗；多副本部署时按副本独立限流）
    LLM_CALLS_PER_MINUTE: int = 20
    # SSRF 白名单：显式放行的主机名（内网 / 本机模型网关），默认空 = 严格拦截；
    # 仅作用于大模型客户端，不影响数据源 / 导入的 SSRF 语义
    LLM_PRIVATE_HOST_ALLOWLIST: list[str] = []
    # llm_run 调用记录保留天数（`cndb llm prune` 使用；本期不自动清理）
    LLM_RUN_RETENTION_DAYS: int = 90
    # 行回收站保留天数（ADR 0139 C5）：到期行由 `cndb tables purge-trash` 物理清理；
    # 0 = 永不自动清理（保留期任务关闭），负值同 0
    TRASH_RETENTION_DAYS: int = 30
    # 大表 DDL 强制确认阈值（需求 0150）：改字段类型时若表行数超过该值且未带 force，
    # 直接 400 并给出影响行数 / 预估耗时；0 = 关闭（默认，行为与改造前一致）
    DDL_IMPACT_FORCE_THRESHOLD_ROWS: int = 0
    # 单次导出的行数上限（需求 0148）：超限直接 400 并提示分批导出；
    # 导出会把全量行载入内存再序列化，因此这是内存安全阀（0 = 不限制，不建议）
    EXPORT_MAX_ROWS: int = 500_000
    # 审计日志 / 统一事件流保留天数（需求 0143）：由 `cndb tables purge-audit` 清理；
    # 0 = 永不自动清理。流水不进备份（ADR 0075），清理后旧记录不可恢复，默认保守 180 天
    AUDIT_RETENTION_DAYS: int = 180

    # API 前缀
    API_V1_PREFIX: str = "/api/v1"
    # 运行时文件目录（全部位于 ~/.cndb 下）
    DATA_DIR: Path = DATA_DIR
    CONFIG_DIR: Path = CONFIG_DIR
    DATABASE_DIR: Path = DATABASE_DIR
    UPLOAD_DIR: Path = UPLOAD_DIR
    STATIC_DIR: Path = STATIC_DIR
    BACKUP_DIR: Path = BACKUP_DIR
    CACHE_DIR: Path = CACHE_DIR
    LOG_DIR: Path = LOG_DIR

    # ── 认证授权（bcrypt/python-jose 已在主依赖中，始终可用）─────────
    JWT_SECRET: str = "cndb-dev-secret-change-in-production"
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 60 * 24  # 默认 24 小时
    AUTH_ENABLED: bool = True  # 默认开启，生产环境必须认证

    # 字段级加密密钥（凭证会话的 secrets 列，见 core/crypto.py）：
    # 留空则回退到 JWT_SECRET 派生 —— 单独配置可让「换 JWT 密钥」不等于「全部密文失效」。
    # 注意：一旦有密文入库，**改这个值会让已有密文无法解密**，需重新保存会话密钥。
    DATASOURCE_SECRET_KEY: str = ""

    # 单机模式（仅本地单机使用）：免登录自动映射内置本地用户；
    # 强制仅回环绑定（127.0.0.1/localhost/::1，各启动入口校验）；
    # 模式内禁用注册/登录/公开分享。
    # 与 AUTH_ENABLED 无关：LOCAL_MODE 下认证依赖直接返回本地用户。
    LOCAL_MODE: bool = Field(
        default=False,
        validation_alias=AliasChoices("LOCAL_MODE", "CNDB_LOCAL_MODE"),
        description="单机模式开关；关闭时行为与多用户网络模式完全一致",
    )

    # ── 插件自动发现目录 ─────────────────────────────────────
    PLUGINS_AUTO_DISCOVER: bool = True
    PLUGINS_DIR: Path = PLUGINS_DIR

    # ── 工作区存储用量快照（ADR 0024）─────────────────────────
    # 用量统计成本随「工作区 × 表 × 行」线性增长，管理台 / 工作区详情 / 上传预判
    # 都不在请求内现算：后台线程按周期重算并落库，读路径只读快照。
    STORAGE_SNAPSHOT_ENABLED: bool = True
    # 定时同步周期（秒）；0 = 关闭定时轮次（仍保留脏唤醒与手动刷新）
    STORAGE_SNAPSHOT_INTERVAL_SECONDS: int = 300
    # 启动后首轮延迟（秒）：避开迁移与静态资源预热的 IO 争抢
    STORAGE_SNAPSHOT_STARTUP_DELAY_SECONDS: int = 3

    # ── PPTX → PDF 衍生预览件（ADR 0129）────────────────────
    # 转换由独立 pdf-worker 容器完成；地址为空 = 功能关闭，行为与 0128 客户端预览一致。
    # 衍生件只写入 CACHE_DIR，可丢弃、可重建，不计配额、不进备份。
    PPTX_PDF_CONVERTER_URL: str = ""
    PPTX_PDF_CONVERTER_TOKEN: str = ""
    # 有界：队列长度 / 单次转换超时 / 源文件上限 / 瞬时失败重试次数
    PPTX_PDF_QUEUE_MAX: int = 32
    PPTX_PDF_TIMEOUT_SECONDS: int = 180
    PPTX_PDF_MAX_SOURCE_BYTES: int = 104857600
    PPTX_PDF_RETRY: int = 1
    # 缓存治理：保留天数与全局容量上限（补扫按此清理）
    PPTX_PDF_CACHE_TTL_DAYS: int = 30
    PPTX_PDF_CACHE_MAX_BYTES: int = 2147483648
    # 低频空闲补扫：周期 0 = 不启动线程（P2 使用）
    PPTX_PDF_SWEEP_INTERVAL_SECONDS: int = 21600
    PPTX_PDF_SWEEP_STARTUP_DELAY_SECONDS: int = 300

    # ── 帮助文档图示例（ADR 0030）────────────────────────────
    # 图示由后端按「代码 + 数据源」生成 SVG 并快照到 CACHE_DIR/help-figures。
    # 请求期按指纹即时重建，后台再按周期全量重建一次兜底 —— 代码更新后
    # 图示不会停留在旧版本，也不需要人工重截图。
    HELP_FIGURES_ENABLED: bool = True
    # 定时重建周期（秒）；0 = 关闭定时轮次（请求期指纹校验仍然生效）
    HELP_FIGURES_INTERVAL_SECONDS: int = 1800
    # 启动后首轮延迟（秒）：让首屏与迁移先跑完
    HELP_FIGURES_STARTUP_DELAY_SECONDS: int = 5

    # ── 文档 FTS 索引一致性校验（需求 0170）────────────────
    # FTS5 无触发器，后台按周期只读校验主表 + trigram 影子表，漂移则全量重建。
    FTS_VERIFY_ENABLED: bool = True
    FTS_VERIFY_INTERVAL_SECONDS: int = 21600
    FTS_VERIFY_STARTUP_DELAY_SECONDS: int = 300

    # ── 配置文件加载 ─────────────────────────────────────
    model_config = {"env_file": str(CONFIG_DIR / ".env"), "env_file_encoding": "utf-8"}


settings = Settings()
