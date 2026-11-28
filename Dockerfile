# Reel in a container: builds the UI, then runs the server with only what it needs.
#   docker compose up -d        (see docker-compose.yml)

# ---- Stage 1: build the UI ----
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY vite.config.js ./
COPY client ./client
RUN npm run build

# ---- Stage 2: the app ----
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4317 \
    REEL_NO_OPEN=1
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY --from=build /app/dist ./dist
COPY docker/entrypoint.sh /usr/local/bin/reel-entrypoint
RUN chmod +x /usr/local/bin/reel-entrypoint && mkdir -p /app/data && chown node:node /app/data

# Ratings, settings, cached scores and the catalog all live here. Mount a volume or folder on it.
VOLUME /app/data
EXPOSE 4317
HEALTHCHECK --interval=30s --timeout=5s --start-period=10m --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4317)+'/api/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["reel-entrypoint"]
CMD ["node", "server/index.mjs"]
