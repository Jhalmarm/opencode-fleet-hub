FROM node:20-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.server.json ./
COPY shared ./shared
COPY server ./server
COPY web ./web
RUN npm run build

FROM node:20-alpine
RUN apk add --no-cache openssh-client
WORKDIR /app
ENV NODE_ENV=production
ENV HUB_PORT=3880
ENV HUB_HOST=0.0.0.0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/web/dist ./web/dist
VOLUME ["/app/data"]
EXPOSE 3880
CMD ["node", "dist/server/index.js"]
