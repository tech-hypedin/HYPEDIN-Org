
# ==================================
# Stage 1: Dependencies
# ==================================
FROM node:22-alpine AS deps

WORKDIR /app

COPY package*.json ./

RUN npm ci


# ==================================
# Stage 2: Build
# ==================================
FROM node:22-alpine AS builder

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV NODE_ENV=development

RUN npm run build


# ==================================
# Stage 3: Production
# ==================================
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3002

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 backend \
    && mkdir -p /app/uploads \
    && chown -R backend:nodejs /app/uploads

COPY package*.json ./

RUN npm ci --omit=dev \
    && npm cache clean --force

COPY --from=builder --chown=backend:nodejs /app/dist ./dist

USER backend

EXPOSE 3002

CMD ["node", "dist/server.js"]