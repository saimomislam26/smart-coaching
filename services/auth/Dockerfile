FROM node:22-alpine AS build
RUN npm i -g pnpm@12.16.1
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
RUN pnpm build

FROM node:22-alpine
RUN npm i -g pnpm@12.16.1
ENV NODE_ENV=production LOG_DIR=/app/logs
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
RUN mkdir -p /app/logs /app/.keys && chown -R node:node /app
USER node
CMD ["node", "dist/main.js"]
