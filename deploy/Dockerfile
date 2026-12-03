# syntax=docker/dockerfile:1
# CMX One Next – Produktionsabbild (Phase 7). Build-Kontext: Repository-Wurzel.
#   app: Node-Server (API, Anmeldung, Migrationen)   web: Caddy mit statischem Frontend + Reverse Proxy
ARG NODE_IMAGE=node:22-bookworm-slim
ARG CADDY_IMAGE=caddy:2-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /src
COPY . .
RUN npm ci --no-audit --no-fund
# Frontend im Produktionsmodus (HTTP-Adapter, Mock-Adapter verweigert) und Server-Bundle
RUN npm run build -w @cmx/web && npm run build -w @cmx/server \
 && node scripts/check-no-json-columns.mjs \
 && ! grep -rlE "Simuliert anmelden|cmx\.mock\.state|createMockApi" apps/web/dist

FROM ${NODE_IMAGE} AS app
ENV NODE_ENV=production \
    CMX_HOST=0.0.0.0 \
    CMX_PORT=8080 \
    CMX_TRUST_PROXY=true \
    CMX_STORAGE_DIR=/data/storage
WORKDIR /app
# 6.4 Texterkennung wie Altversion: Poppler (pdfinfo/pdftotext/pdftoppm) und Tesseract mit Deutsch/Englisch aus den
# Debian-Paketquellen; Prüfung von Werkzeugen und Sprachdaten beim Bauen
RUN apt-get update \
 && apt-get install -y --no-install-recommends poppler-utils tesseract-ocr tesseract-ocr-deu tesseract-ocr-eng \
 && rm -rf /var/lib/apt/lists/* \
 && pdfinfo -v >/dev/null 2>&1 && pdftoppm -v >/dev/null 2>&1 \
 && tesseract --list-langs 2>/dev/null | grep -qx deu && tesseract --list-langs 2>/dev/null | grep -qx eng
COPY --from=build /src/apps/server/dist ./dist
COPY --from=build /src/apps/server/migrations ./migrations
COPY --from=build /src/package.json /tmp/root-package.json
# Laufzeit braucht nur `pg`; Version aus dem Server-Paket übernehmen. Entwicklungs-Seed entfernen.
COPY --from=build /src/apps/server/package.json /tmp/server-package.json
RUN node -e "const s=require('/tmp/server-package.json');const r=require('/tmp/root-package.json');require('fs').writeFileSync('package.json',JSON.stringify({name:'cmx-one-server',version:r.version,private:true,type:'module',dependencies:{pg:s.dependencies.pg}},null,2))" \
 && npm install --omit=dev --no-audit --no-fund \
 && rm -f dist/dev-seed.js dist/dev-seed.js.map /tmp/*-package.json \
 && mkdir -p /data/storage && chown -R node:node /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]

FROM ${CADDY_IMAGE} AS web
COPY --from=build /src/apps/web/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
