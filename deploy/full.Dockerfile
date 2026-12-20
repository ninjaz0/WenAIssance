FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /usr/local/bin/uv
WORKDIR /app/services/vision
ENV PYTHONDONTWRITEBYTECODE=1 UV_PYTHON_DOWNLOADS=never
COPY services/vision/pyproject.toml services/vision/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --no-cache
WORKDIR /app
ENV PATH="/app/services/vision/.venv/bin:$PATH" PYTHONPATH="/app/services/vision"
COPY services/vision/app/ services/vision/app/
COPY contracts/*.schema.json contracts/
COPY data/colors/traditional.csv data/colors/
COPY data/kb/*.yaml data/kb/
COPY data/refs/manifest.jsonl data/refs/
COPY eval/e2/curated.json eval/e2/
COPY eval/e3/*.py eval/e3/
COPY deploy/full.py deploy/snapshots.py deploy/
COPY apps/web/dist/ apps/web/dist/
RUN python -c "import cv2, uvicorn, segno" && mkdir -p var && chown 65534:65534 var
USER 65534:65534
CMD ["python", "-m", "uvicorn", "deploy.full:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-access-log", "--no-proxy-headers"]
