# Static build of islandbitcoin.com, served by nginx on port 3000 (the port Caddy on the
# droplet already proxies to). The Lightning address routes (/.well-known/lnurlp/*,
# /.well-known/nostr.json, /api/*) are routed by Caddy straight to the lightning server,
# so this container only serves files.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/out /usr/share/nginx/html
EXPOSE 3000
