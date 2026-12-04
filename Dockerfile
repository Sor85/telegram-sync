FROM --platform=$BUILDPLATFORM node:22-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/index.html frontend/vite.config.ts frontend/tsconfig.json frontend/tsconfig.app.json frontend/tsconfig.node.json frontend/components.json ./
COPY frontend/public ./public
COPY frontend/src ./src
RUN npm run build

FROM ghcr.io/astral-sh/uv:0.11.7 AS uv
FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PATH="/opt/venv/bin:$PATH" \
    UV_PROJECT_ENVIRONMENT=/opt/venv DATA_DIR=/data DOWNLOAD_DIR=/downloads \
    FRONTEND_DIR=/app/frontend/dist
WORKDIR /app
COPY backend/pyproject.toml backend/uv.lock ./
RUN --mount=from=uv,source=/uv,target=/usr/local/bin/uv \
    uv sync --locked --no-dev --no-install-project \
    && groupadd --gid 10001 telegram \
    && useradd --uid 10001 --gid 10001 --no-create-home telegram \
    && install -d -m 0700 -o telegram -g telegram /data \
    && install -d -m 0755 -o telegram -g telegram /downloads
COPY backend/app ./app
COPY --from=web /web/dist ./frontend/dist
USER telegram
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
    CMD ["python", "-c", "from urllib.request import urlopen; urlopen('http://127.0.0.1:8787/api/health', timeout=2).close()"]
CMD ["uvicorn", "app.main:from_env", "--factory", "--host", "0.0.0.0", "--port", "8787", "--workers", "1", "--no-access-log"]
