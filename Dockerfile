FROM node:20-alpine AS web-build

WORKDIR /app/web
COPY web/package.json ./
RUN npm install --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
WORKDIR /app
COPY server/pyproject.toml ./server/pyproject.toml
COPY server/src/ ./server/src/
RUN python -m pip install --no-cache-dir ./server
COPY --from=web-build /app/web/out/ ./web/out/
RUN mkdir -p /app/data
COPY data/wishes.txt /app/data/wishes.txt

WORKDIR /app/server
EXPOSE 8000
CMD ["uvicorn", "src.main:app", "--host", "0.0.0.0", "--port", "8000"]
