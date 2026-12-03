# The web image: Node.js bundles the app, an unprivileged nginx serves it. Both base images are pinned by tag and
# digest (Node.js of the "engines" major in package.json); Dependabot proposes updates. The pipeline lints, type-checks
# and tests before it builds the image, so the build stage only bundles.

FROM node:24.22.2-trixie-slim@sha256:0820eaa85e07d0490446dd01d14707e17e6108a36988cf374899cd057eb3812d AS build
WORKDIR /app
# The dependency layer stays cached while only the source changes.
COPY package.json package-lock.json .npmrc ./
RUN npm ci --ignore-scripts
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
RUN npm run bundle

# nginx stable (1.30) on Alpine without extra modules, as user 101 on port 8080: the gateway's Service "web" targets it.
FROM nginxinc/nginx-unprivileged:1.30.6-alpine-slim@sha256:5d8bb9437d74a600ec5dbf90c035451c724dc33eac8d3a71078f6f8612c345f6

# The base image's nginx.conf includes conf.d/*.conf. Its entrypoint sources 18-chance-csp.envsh, which sets
# CHANCE_ISSUER_ORIGIN from config.json, and then renders templates/ into conf.d/.
COPY nginx/default.conf.template /etc/nginx/templates/
COPY nginx/security-headers.conf /etc/nginx/snippets/
COPY --chmod=0755 nginx/18-chance-csp.envsh /docker-entrypoint.d/

# The welcome and error pages of the base image go; the app takes their place. Its config.json holds the development
# defaults: the chart mounts a ConfigMap over it, compose.yaml a file.
USER root
RUN rm -rf /usr/share/nginx/html/*
COPY --from=build /app/dist /usr/share/nginx/html
USER 101

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
