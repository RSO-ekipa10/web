# The web image: Node.js bundles the app, an unprivileged nginx serves it. Both base images are pinned by tag and
# digest (Node.js of the "engines" major in package.json); Dependabot proposes updates. The pipeline lints, type-checks
# and tests before it builds the image, so the build stage only bundles.

FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS build
WORKDIR /app
# The dependency layer stays cached while only the source changes.
COPY package.json package-lock.json .npmrc ./
RUN npm ci --ignore-scripts
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
RUN npm run bundle

# nginx stable (1.30) on Alpine without extra modules, as user 101 on port 8080: the gateway's Service "web" targets it.
# The official image, since nginx-unprivileged gets its updates months later; nginx.conf holds what differs without root.
FROM nginx:1.30.9-alpine-slim@sha256:2192246648c6f5e77d39051cc572201eca0eb006a4bad0347eeab4768415b682

# nginx.conf includes conf.d/*.conf. The image's entrypoint sources 18-chance-csp.envsh, which sets
# CHANCE_ISSUER_ORIGIN from config.json, and 19-chance-peers.envsh, and then renders templates/ into conf.d/.
COPY nginx/nginx.conf /etc/nginx/
COPY nginx/default.conf.template /etc/nginx/templates/
COPY nginx/security-headers.conf /etc/nginx/snippets/
COPY --chmod=0755 nginx/18-chance-csp.envsh nginx/19-chance-peers.envsh /docker-entrypoint.d/

# The welcome and error pages of the base image go; the app takes their place. Its config.json holds the development
# defaults: the chart mounts a ConfigMap over it, compose.yaml a file.
RUN rm -rf /usr/share/nginx/html/* && chown -R 101:101 /etc/nginx/conf.d
COPY --from=build /app/dist /usr/share/nginx/html
USER 101

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
