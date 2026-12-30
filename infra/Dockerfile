# Nginx image: builds the SPA (app/) and serves it together with the reverse-proxy config (P0.6/P0.7).
# Build context is the repository root:  docker build -f infra/Dockerfile .

FROM node:20-alpine AS app-build
WORKDIR /app
COPY package.json package-lock.json ./
COPY app/package.json app/
COPY backend/package.json backend/
COPY automation/package.json automation/
RUN npm ci --workspace=app
COPY app app
RUN npm run build -w app

# >= 1.27.3 is required for `resolve` on upstream servers (see nginx.conf).
FROM nginx:1.27-alpine AS runtime
COPY infra/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=app-build /app/app/dist /usr/share/nginx/html
EXPOSE 80
