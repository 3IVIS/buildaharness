# Build from the repository root (the server bundles the runtime's safe web access from source):
#   docker build -f packages/proxy/Dockerfile -t buildaharness-proxy .
FROM node:20-alpine AS build
WORKDIR /app/packages/proxy
COPY packages/proxy/package.json ./
RUN npm install --omit=dev && npm install --no-save esbuild
COPY packages/proxy/tsconfig.json ./
COPY packages/proxy/src ./src
COPY packages/runtime/src/web*.ts ../runtime/src/
COPY packages/runtime/src/parts/untrusted-wrap.ts ../runtime/src/parts/
RUN npx esbuild src/server.ts --bundle --platform=node --target=node20 --format=cjs --outfile=dist/server.js

FROM node:20-alpine
WORKDIR /app
COPY --from=build /app/packages/proxy/dist ./dist

# Run as non-root
RUN addgroup -S proxy && adduser -S proxy -G proxy
USER proxy

EXPOSE 8787

# Health check — matches GET /health endpoint
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:8787/health || exit 1

# Start the Node.js server (src/server.ts, the Node-specific entry point).
CMD ["node", "dist/server.js"]
