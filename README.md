# Telegram Sync

自托管的 Telegram 视频、图片和文件下载工具，内置 WebUI。使用自己的 Telegram 用户会话，通过 MTProto 下载，不需要挂着 Telegram Web、油猴脚本或 Bot。

- **收藏夹（Saved Messages）**：按所选类型（视频、图片、文件、消息链接）分页列出收藏，支持批量提交下载；消息链接只取所选类型的附件，只选链接时取全部类型。贴纸、GIF 动图和语音消息不计入。
- **消息链接**：支持公开频道、账号已加入的私有频道或超级群、论坛话题，以及包含视频的媒体相册；链接解析页只下载视频。带 `?single` 的链接只取指定的一条消息。
- **下载队列**：提供下载进度，按账号、Telegram 文件 ID 和目标目录去重，失败可重试。任务和会话写入 SQLite，服务重启后未完成任务重新下载。完整文件才会出现在下载目录中，也可以通过 API 下载成品。
- **收藏夹同步**：按类型和时间间隔同步到本地，首次全量、之后增量，支持先预览再确认，以及识别本地已有文件。
- **视频下载画质**：「设置 → 下载引擎与内容策略」默认下载 Telegram 消息的主文件，不代表最高画质。可选最高可用分辨率或偏好 1080p、720p、480p（按画面短边匹配）。优先选不超过指定档位的最高版本，全部超过时选最接近的版本；只有一个版本时仍下载该版本。不做本地转码。设置适用于新入队和后续同步的任务，不回溯同步历史，也不改动已入队任务。

不支持外部网站链接、评论链接、故事、未加入的私有频道、付费媒体或阅后即焚媒体。开启内容保护（禁止转发与保存）的频道或群组默认不下载，可在 WebUI 设置页切换为允许，或预设环境变量 `ALLOW_PROTECTED_CONTENT=1`；该开关保存在 `DATA_DIR/settings.json`，持久化生效。只下载自己有权保存的内容。

## Docker 部署

1. 在 [my.telegram.org](https://my.telegram.org) 的 **API development tools** 获取 `api_id` 和 `api_hash`。
2. 将项目推送到自己的 GitHub 仓库。默认分支推送后，**构建并发布容器**工作流会先验证代码，再构建并试启动 `linux/amd64`、`linux/arm64` 镜像，通过后发布到 GHCR。也可以在 Actions 页手动触发。实际镜像名和标签以工作流结果为准，例如 `ghcr.io/<owner>/<repo>:latest`。
3. 在部署机把 `compose.yaml` 和 `.env.example` 放在同一目录，复制 `.env.example` 为 `.env`。填写实际 `TELEGRAM_SYNC_IMAGE`。`WEB_ACCESS_KEY` 可留空，首次打开 WebUI 时强制设置非空密钥；也可用环境变量预设（优先于页面保存值）。不强制字符数，建议使用 `openssl rand -hex 32` 生成随机密钥。`TG_API_ID`、`TG_API_HASH`、`DOWNLOAD_WORKERS` 和 `ALLOW_PROTECTED_CONTENT` 可留空，启动后直接在 WebUI 引导页或设置页配置并持久化。私有镜像需提前登录 GHCR。
4. 创建下载目录后启动。容器以 UID/GID `10001` 运行；Linux 上需给这个用户写权限：

   ```sh
   mkdir -p downloads
   sudo chown 10001:10001 downloads
   docker compose pull
   docker compose up -d
   docker compose ps
   ```

5. 浏览器打开 `http://<部署机的局域网IP>:8787`。未配置访问密钥时，必须输入并确认密钥才能进入 Telegram 配置和登录步骤；已有密钥时先解锁。健康检查接口为 `/api/health`。

`./downloads` 保存可直接访问的成品文件；Compose 的 `state` 卷保存 Telegram 会话和任务数据库。不要使用 `docker compose down -v`，除非明确要清除状态。更换 Telegram 账号建议使用单独的新部署和数据目录。每个数据卷只运行一个容器实例；下载并发由 `DOWNLOAD_WORKERS` 控制，默认 2，范围 1–4。

页面设置的访问密钥以加盐 scrypt 哈希保存到 `DATA_DIR/web-access.json`（权限 `0600`），不保存明文，重启后仍然有效；该文件不通过设置接口回传。首次初始化只允许成功一次，完成前所有业务接口均禁止未认证访问。未设置密钥的实例只应在可信网络启动并立即完成初始化，避免其他访问者抢先设置。文件损坏或无法读取时拒绝启动，不会自动恢复为可初始化状态。

**安全**：`telegram.session` 相当于已登录凭据；不要分享、提交或把它挂到公开目录。局域网的 HTTP 不加密，只在可信网络使用。远程访问应走 VPN 或 HTTPS 反代；HTTPS 反代场景将 `SECURE_COOKIE` 设为 `1`，并限制 WebUI 端口的直接访问（同机反代可设 `WEB_BIND=127.0.0.1`）。清除浏览器的站点 Cookie 后需重新输入访问密钥，不会断开 Telegram 或停止后台任务。

### 更新

```sh
docker compose pull
docker compose up -d
```

## 收藏夹同步

在「设置 → 收藏夹同步」选择类型、目标目录和间隔（1–1440 分钟）。「启用定时同步」默认关闭；开启并保存后，服务端在设定间隔到期时同步，无需保持 WebUI 打开。未启用定时也可点「预览同步」，检查待下载、本地已存在、已下载、已在队列和无法处理的条目，再点「确认同步」。预览不创建任务、不推进进度，生成后 15 分钟内有效；有效期间暂缓定时同步。关闭或取消预览不执行同步。

- 目标目录留空时使用 `DOWNLOAD_DIR`（容器内默认 `/downloads`）。可直接选择预先创建的 `/downloads` 子目录。若要同步到另一个宿主目录，**先**在 Compose 中将该目录以读写方式挂载到容器（例如 `/sync-target`），设置 `SYNC_ROOT=/sync-target` 并重建容器，再在 WebUI 填写 `/sync-target` 或其子目录。同步目录须已存在，运行用户须可读写，文件系统须支持硬链接。仅挂载专用目标目录，不要挂载系统目录或凭据目录。
- 进度按 Telegram 账号、目标目录和类型组合保存在 SQLite。首次扫描全量，后续只处理新增消息，不删除本地文件，也不追踪既有收藏消息的编辑。遇到连接错误或限流不会推进进度；不可访问或无对应附件的链接记为略过，已入队但下载失败的任务可在队列重试。
- 同一目录内重复的 Telegram 文件 ID 不会再次下载。本地已有未登记的同名、同大小普通文件会直接标记为已下载，这是启发式校验，并不证明字节相同。其他文件下载后在目标目录用 SHA-256 比对同大小文件；相同内容复用已有文件，否则按原名保存，重名用 `(2)` 等后缀，绝不覆盖。内容相同但文件 ID 或名称不同，仍可能需要先传输一次才能比对。手动从收藏夹或链接页加入的下载任务仍使用默认下载目录和原有命名方式。

## 本地开发

后端需要 uv 和 Python 3.12：

```sh
cd backend
uv sync --locked --python 3.12
# WEB_ACCESS_KEY 可省略，首次打开 WebUI 时设置；也可用环境变量预设：
uv run --locked uvicorn app.main:from_env --factory --host 0.0.0.0 --port 8787 --workers 1 --no-access-log
```

本地启动时环境变量由终端传入，不自动加载 Compose 的 `.env`。后端测试：`cd backend && uv run --locked pytest -q`；后端构建：`cd backend && uv build`。测试使用模拟会话，不访问 Telegram。

前端需要 Node.js 22+：

```sh
cd frontend
npm ci
npm run dev
```

开发服务器默认监听局域网并将 `/api` 代理至 `http://127.0.0.1:8787`。运行 `npm run build` 后，后端默认通过 `FRONTEND_DIR`（默认为 `frontend/dist`）直接提供静态页面。

## 接口说明

接口实现见 [`backend/app/main.py`](backend/app/main.py)。容器镜像已内置前端静态产物，由 FastAPI 同源提供页面；如需替换前端，可通过 `FRONTEND_DIR` 指定含 `index.html` 的目录。

所有 `POST` 请求发送 JSON（没有参数时发送 `{}`），并附上 `X-Telegram-Sync: 1`。错误响应的 `detail` 是可展示的文本。

| 接口 | 用途 |
| --- | --- |
| `GET /api/session`、`POST /api/session/unlock` | 查询 `authorized` / `setup_required`、用 `{"key":"…"}` 解锁并设置 Cookie |
| `POST /api/session/setup` | 仅未设置密钥时可用，提交 `{"key":"…","confirmation":"…"}` 持久化密钥并自动解锁；已初始化或已预设环境密钥时返回 409 |
| `GET /api/settings`、`POST /api/settings` | 读取和保存运行时设置（`api_id`、`api_hash`、`workers`、`allow_protected`、`video_quality`），`video_quality` 支持 `original`、`highest`、`1080p`、`720p`、`480p`，持久化至 `DATA_DIR/settings.json` 并立即生效 |
| `GET /api/telegram`、`POST /api/telegram/logout` | 查询登录阶段：`unconfigured`、`phone`、`code`、`password`、`ready`；已登录且有头像时含 `avatar_version`；退出当前 Telegram 会话 |
| `GET /api/telegram/avatar` | 获取当前登录账号的小尺寸 JPEG 头像；未设置头像时返回 404，页面显示名字缩写 |
| `POST /api/telegram/code`、`POST /api/telegram/sign-in`、`POST /api/telegram/password` | 依次发送 `{"phone":"+…"}`、`{"code":"…"}`、`{"password":"…"}`（仅两步验证时）；按响应的 `step` 切换页面 |
| `GET /api/saved?before=0&kinds=video,photo,file,link` | 分页读取收藏，`kinds` 为逗号分隔的类型，缺省为 `video,link`；响应 `items`（附件带 `kind`）、`next_before` |
| `GET /api/sync?page=1`、`POST /api/sync/settings` | 查看设置、调度和分页预览状态；保存 `{"enabled":false,"interval":60,"directory":"","kinds":["video","photo","file","link"]}` |
| `POST /api/sync/preview`、`POST /api/sync/discard`、`POST /api/sync/run` | 后台生成只读预览（202）、取消预览、用 `{"token":"…"}` 确认当前预览并提交队列 |
| `POST /api/jobs`、`GET /api/jobs?page=1` | 提交 `{"saved_ids":[],"links":[],"kinds":["video"]}`，`kinds` 决定从链接取 `video`、`photo`、`file` 中的哪些附件，缺省只取视频；响应 `added`、`duplicates`、`errors`。队列查询返回 `items`、`has_more`、`counts` |
| `POST /api/jobs/{job_id}/retry`、`GET /api/jobs/{job_id}/file` | 重试失败任务；下载已完成的文件 |

MIT 许可证。
