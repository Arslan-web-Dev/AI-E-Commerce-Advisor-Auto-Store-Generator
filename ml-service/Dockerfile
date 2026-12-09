FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    ML_SERVICE_HOST=0.0.0.0 \
    ML_SERVICE_PORT=8000

WORKDIR /app

# Copy shared configuration required at runtime (ml-service/config.py reads REPO_ROOT/config)
COPY config ./config
COPY ml-service/requirements.txt ./ml-service/requirements.txt

RUN pip install --no-cache-dir -r ./ml-service/requirements.txt

COPY ml-service ./ml-service

WORKDIR /app/ml-service

RUN addgroup --system appgroup && adduser --system --ingroup appgroup appuser \
    && mkdir -p /app/ml-service/data /app/ml-service/artifacts \
    && chown -R appuser:appgroup /app/ml-service

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\", os.environ.get(\"ML_SERVICE_PORT\", \"8000\"))}/health', timeout=3)"

CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}"]
