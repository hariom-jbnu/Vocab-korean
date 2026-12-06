# syntax=docker/dockerfile:1
#
# The whole platform in one image: API, website and the Korean 2000 library.
# Build from the repository root (the word list lives in ../data/plan):
#
#   docker build -f platform/Dockerfile -t vocab-platform .
#   docker run -p 8787:8787 -v vocab-data:/data vocab-platform
#
# or simply `docker compose up -d` in platform/ (see compose.yaml).

# Any Node 22.15+ image works; override to pin a digest or use a mirror.
ARG NODE_IMAGE=node:22-bookworm-slim

# ---- build: install everything, bundle the server, build the website ----
FROM ${NODE_IMAGE} AS build
WORKDIR /app/platform
ENV NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false NPM_CONFIG_AUDIT=false
COPY platform/package.json platform/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY platform/ ./
RUN npm run build:web && npm run build:server \
 && npm prune --omit=dev

# ---- runtime: production packages, the bundles and migrations only ----
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    DATA_DIR=/data \
    HOST=0.0.0.0 \
    API_PORT=8787 \
    LOG_FORMAT=json
WORKDIR /app/platform
COPY --from=build /app/platform/package.json ./
COPY --from=build /app/platform/node_modules ./node_modules
COPY --from=build /app/platform/drizzle ./drizzle
COPY --from=build /app/platform/dist ./dist
COPY data/plan /app/data/plan
COPY --chmod=755 platform/docker/entrypoint.sh /usr/local/bin/vocab-entrypoint
# The app runs as the unprivileged "node" user (1000) and writes only to /data.
RUN mkdir -p /data && chown node:node /data
USER 1000:1000
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.API_PORT || 8787) + '/api/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["vocab-entrypoint"]
CMD ["node", "--enable-source-maps", "dist/server/index.js"]
