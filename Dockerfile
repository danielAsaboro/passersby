# One container: builds the site, then runs the relay that serves it.
# The host must allow outbound UDP (HyperDHT) and inbound WebSockets.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY patches ./patches
RUN npm ci
COPY . .
RUN npm run build
ENV PORT=8787
EXPOSE 8787
CMD ["node", "server/relay.mjs"]
