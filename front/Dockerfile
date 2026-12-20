FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json tsconfig.json vite.config.ts index.html ./
RUN npm ci

COPY src ./src
COPY --from=shared / /back/packages/shared/src/

ARG VITE_API_URL=/api/v1
ENV VITE_API_URL=$VITE_API_URL

RUN npm run build

FROM nginx:1.27-alpine AS runner

ENV PORT=80
ENV API_UPSTREAM=http://api:3000
ENV PILOT_UPSTREAM=http://127.0.0.1:1
ENV NGINX_ENVSUBST_FILTER='^(PORT|API_UPSTREAM|PILOT_UPSTREAM)$'

COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
