# One Dockerfile builds every service. Pick which one with --build-arg SERVICE=<folder>:
#   docker build --build-arg SERVICE=orders-service -t shop/orders-service:dev services/
FROM node:24-alpine

ARG SERVICE
RUN test -n "$SERVICE" || (echo "--build-arg SERVICE=<service-folder> is required" && false)

ENV NODE_ENV=production \
    SERVICE_NAME=${SERVICE}

WORKDIR /app

# Install dependencies first so Docker caches this layer between code changes.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY shared ./shared
COPY ${SERVICE} ./service

# Run as the non-root "node" user that ships with the image (uid 1000).
# Use the numeric ID: Kubernetes' runAsNonRoot check can't verify a user *name*.
USER 1000:1000
EXPOSE 8080
ENV PORT=8080

# Run node directly, not through npm, so SIGTERM reaches the app and stdout stays pure JSON.
CMD ["node", "service/index.js"]
