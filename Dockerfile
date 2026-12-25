FROM node:22-bookworm-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@10.15.1
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
COPY shared/package.json shared/
COPY e2e/package.json e2e/

FROM base AS backend-build
RUN pnpm install --frozen-lockfile --filter "backend..."
COPY shared shared
COPY backend backend
RUN pnpm --filter backend prisma:generate && pnpm --filter backend build

FROM base AS frontend-build
RUN pnpm install --frozen-lockfile --filter "frontend..."
COPY shared shared
COPY frontend frontend
RUN pnpm --filter frontend build

FROM backend-build AS backend
ENV NODE_ENV=production \
    PORT=3000 \
    STORAGE_LOCAL_DIR=/data/uploads
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
WORKDIR /app/backend
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/readyz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && exec node dist/index.js"]

FROM nginx:1.27-alpine AS web
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=frontend-build /app/frontend/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1

FROM backend-build AS demo
RUN apt-get update \
  && apt-get install -y --no-install-recommends nginx-light \
  && rm -rf /var/lib/apt/lists/* /etc/nginx/sites-enabled /etc/nginx/conf.d/*
COPY docker/demo/nginx.conf /etc/nginx/nginx.conf
COPY docker/demo/start.sh /usr/local/bin/start-demo
COPY docker/security-headers.conf /etc/nginx/security-headers.conf
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=frontend-build /app/frontend/dist /usr/share/nginx/html
RUN sed -i 's#http://backend:3000#http://127.0.0.1:3000#; s/listen 80;/listen 10000;/' /etc/nginx/conf.d/default.conf \
  && chmod 755 /usr/local/bin/start-demo \
  && mkdir -p /data/uploads && chown -R node:node /data
ENV NODE_ENV=production \
    STORAGE_LOCAL_DIR=/data/uploads
USER node
RUN nginx -t
WORKDIR /app/backend
EXPOSE 10000
CMD ["start-demo"]
