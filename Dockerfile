ARG NODE_IMAGE=docker.m.daocloud.io/library/node:22-alpine
FROM ${NODE_IMAGE}

WORKDIR /app
ENV NODE_ENV=production
ARG NPM_REGISTRY=https://registry.npmmirror.com

COPY package.json package-lock.json* ./
RUN npm config set registry ${NPM_REGISTRY} && npm install --omit=dev

COPY server.js ./
COPY public ./public

RUN mkdir -p /data
ENV DATA_DIR=/data
EXPOSE 8122

CMD ["node", "server.js"]
