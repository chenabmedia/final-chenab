# syntax=docker/dockerfile:1

FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps --no-audit --no-fund

COPY tsconfig.json vite.config.ts index.html firebase-applet-config.json server.ts ./
COPY public ./public
COPY scripts ./scripts
COPY src ./src

# Build-time client configuration passed via --build-arg (never hardcoded, never echoed in logs)
ARG VITE_FIREBASE_API_KEY
ARG VITE_API_BASE_URL

RUN VITE_FIREBASE_API_KEY="$VITE_FIREBASE_API_KEY" \
    VITE_API_BASE_URL="$VITE_API_BASE_URL" \
    node scripts/validate-docker-env.mjs && \
    VITE_FIREBASE_API_KEY="$VITE_FIREBASE_API_KEY" \
    VITE_API_BASE_URL="$VITE_API_BASE_URL" \
    sh -c "npm run lint && npm run build"

FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    STRICT_ADMIN_SDK=true

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --legacy-peer-deps --ignore-scripts --no-audit --no-fund && \
    npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json

RUN chown -R node:node /app
USER node

EXPOSE 8080
CMD ["node", "dist-server/server.js"]
