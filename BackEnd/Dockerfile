# syntax=docker/dockerfile:1

# Production image for the webhook delivery system (M6.3).
#
# The same image runs the API and the worker; PROCESS_ROLE selects the role
# (D36). The runtime stage contains production dependencies only, so migrations
# are applied with the Prisma CLI from an operator machine or with the `migrate`
# service in Infra/docker-compose.prod.yml (see Docs/deployment.md).

# Node 24 LTS, pinned to the version recorded in Docs/decisions.md (D35).
FROM node:24.23.0-alpine AS deps
# Prisma's CLI/schema engine on Alpine needs OpenSSL. This stage feeds `build`
# and the Compose `migrate` service; the runtime stage stays minimal.
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
# Prisma 7 loads prisma7.config.ts, which reads DATABASE_URL. `prisma generate`
# never connects, so a placeholder keeps the build independent of any database.
ENV DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build
COPY prisma ./prisma
COPY prisma7.config.ts tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:24.23.0-alpine AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24.23.0-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# Kept for auditing the deployed schema. The runtime does not apply migrations.
COPY prisma ./prisma

# The official Node image ships an unprivileged `node` user (uid 1000).
USER node

# Railway injects PORT; the default matches local runs (D37).
EXPOSE 3000

CMD ["node", "dist/main.js"]
