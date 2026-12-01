# Builds and serves the dashboard (frontend/). Render passes env vars as build args.
FROM node:22-alpine AS build
WORKDIR /app
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
ARG VITE_RPC_URL=https://rpc.elysium.kinetiq.xyz
ARG VITE_TREASURY_ADDRESS
ARG VITE_TOKEN_ADDRESS
ARG VITE_POOL_ID
ARG VITE_X_URL
ARG VITE_GITHUB_URL
RUN npm run build

FROM nginx:1.27-alpine
COPY --from=build /app/dist /usr/share/nginx/html
RUN printf 'server {\n  listen 10000;\n  root /usr/share/nginx/html;\n  location / { try_files $uri /index.html; }\n}\n' > /etc/nginx/conf.d/default.conf
EXPOSE 10000
