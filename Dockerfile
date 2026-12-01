FROM node:24-bookworm-slim AS frontend
WORKDIR /build/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM rust:1.95-bookworm AS backend
WORKDIR /build
COPY backend/ backend/
COPY registry/ registry/
COPY docs/api/openapi.json docs/api/openapi.json
RUN cargo build --manifest-path backend/Cargo.toml --release --locked

FROM debian:bookworm-slim
RUN groupadd --gid 10001 filament && useradd --uid 10001 --gid filament --no-create-home filament \
    && install -d -m 0700 -o filament -g filament /data
COPY --from=backend /build/backend/target/release/filament-tracker /usr/local/bin/
COPY --from=frontend /build/frontend/dist /app
ENV BIND_ADDR=0.0.0.0:8080 DB_PATH=/data/filament.sqlite3 STATIC_DIR=/app
USER 10001:10001
VOLUME ["/data"]
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/filament-tracker"]
