# Built from an unpacked linger-server release (it contains the finished web interface). See deploy/README.md.
FROM node:22-bookworm AS modules
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends bubblewrap openssh-client ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=modules /app/server/node_modules /app/server/node_modules
COPY server /app/server
COPY deploy /app/deploy
COPY client/dist /app/client/dist
COPY LICENSE /app/
RUN mkdir /data /backups && chown node:node /data /backups && chmod 700 /data /backups
ENV NODE_ENV=production KESTREL_DATA=/data KESTREL_BACKUPS=/backups KESTREL_LISTEN=0.0.0.0 PORT=4100
USER node
WORKDIR /app/server
VOLUME ["/data", "/backups"]
CMD ["node", "src/index.js"]
