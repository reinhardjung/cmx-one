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
    CMX_STORAGE_DIR=/data/storage \
    NMAP_PRIVILEGED=1
WORKDIR /app
# 6.4 Texterkennung wie Altversion: Poppler (pdfinfo/pdftotext/pdftoppm) und Tesseract mit Deutsch/Englisch aus den
# Debian-Paketquellen; Prüfung von Werkzeugen und Sprachdaten beim Bauen.
# WebScan (24.12.2026): Python, nmap, dig und openssl; nmap darf als Benutzer „node“ rohe Pakete senden (UDP-Ports).
# WordPress-Wartung (20.12.2026): Chromium (headless) für den Bildvergleich der wichtigsten Seiten vor/nach Updates.
RUN apt-get update \
 && apt-get install -y --no-install-recommends poppler-utils tesseract-ocr tesseract-ocr-deu tesseract-ocr-eng chromium fonts-liberation \
    python3 nmap bind9-dnsutils openssl ca-certificates libcap2-bin \
 && setcap cap_net_raw+ep /usr/bin/nmap \
 && rm -rf /var/lib/apt/lists/* \
 && pdfinfo -v >/dev/null 2>&1 && pdftoppm -v >/dev/null 2>&1 \
 && tesseract --list-langs 2>/dev/null | grep -qx deu && tesseract --list-langs 2>/dev/null | grep -qx eng \
 && test -x /usr/bin/chromium
COPY --from=build /src/apps/server/dist ./dist
COPY --from=build /src/apps/server/migrations ./migrations
# Hosting-Server: Skripte, die CMX beim Vorbereiten über das Termix-Plugin auf den VPS überträgt
COPY --from=build /src/deploy/hosting ./hosting
# WebScan: Skripte und die Schriften der Netzwerkdokumentation
COPY --from=build /src/deploy/webscan ./webscan
COPY --from=build /src/apps/server/src/netscan/fonts ./webscan/schriften
# Handbücher, die CMX unter Dateien → Support ablegt (Regel 180)
COPY --from=build /src/docs/handbuecher/*.pdf ./handbuecher/
# Hilfeseite: Startdatei des Frontends, in die der Server Titel und Vorschaubild für weitergeleitete Links einsetzt
COPY --from=build /src/apps/web/dist/index.html ./web/index.html
COPY --from=build /src/package.json /tmp/root-package.json
# Laufzeit braucht nur `pg`, das Claude-SDK (Websites generieren) sowie Lighthouse und Puppeteer (SiteScan); Versionen aus dem Server-Paket übernehmen. Entwicklungs-Seed entfernen.
COPY --from=build /src/apps/server/package.json /tmp/server-package.json
RUN node -e "const s=require('/tmp/server-package.json');const r=require('/tmp/root-package.json');require('fs').writeFileSync('package.json',JSON.stringify({name:'cmx-one-server',version:r.version,private:true,type:'module',dependencies:Object.fromEntries(['pg','@anthropic-ai/sdk','lighthouse','puppeteer-core'].map((k)=>[k,s.dependencies[k]]))},null,2))" \
 && npm install --omit=dev --no-audit --no-fund \
 && rm -f dist/dev-seed.js dist/dev-seed.js.map /tmp/*-package.json \
 && mkdir -p /data/storage /data/websites && chown -R node:node /data && chmod 0777 /data/websites
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]

# Kopia-Sicherungsdienst (optional, CMX_KOPIA=1): pg_dump passend zur Datenbank (PostgreSQL 16), SQLite für die
# Online-Sicherung von Pocket ID, Kopia als offizielles Release mit geprüftem SHA-256 (wie Altversion: 0.23.1).
FROM postgres:16-alpine AS backup
ARG KOPIA_VERSION=0.23.1
ARG KOPIA_SHA256_AMD64=416d0f84a3dbb321a8b2d8f0997b1a0a6e915babe79ee76fa6e4d2bd1e1c5178
ARG KOPIA_SHA256_ARM64=a4ffbc019e0b0f932e2632054e73ec521dc1e80172a00095369c53ecf4e5a6cb
ARG TARGETARCH
RUN apk add --no-cache nodejs sqlite ca-certificates tzdata tar zstd findutils \
 && case "${TARGETARCH:-amd64}" in amd64) a=x64; sum="$KOPIA_SHA256_AMD64";; arm64) a=arm64; sum="$KOPIA_SHA256_ARM64";; *) echo "Architektur nicht unterstützt" >&2; exit 1;; esac \
 && wget -qO /tmp/kopia.tgz "https://github.com/kopia/kopia/releases/download/v${KOPIA_VERSION}/kopia-${KOPIA_VERSION}-linux-${a}.tar.gz" \
 && echo "$sum  /tmp/kopia.tgz" | sha256sum -c - \
 && tar -xzf /tmp/kopia.tgz -C /tmp \
 && install -m 0755 "/tmp/kopia-${KOPIA_VERSION}-linux-${a}/kopia" /usr/local/bin/kopia \
 && rm -rf /tmp/kopia* \
 && mkdir -p /data/websites && chmod 0777 /data/websites \
 && kopia --version && pg_dump --version && sqlite3 --version && node --version
WORKDIR /app
COPY --from=app /app/dist ./dist
COPY --from=app /app/node_modules ./node_modules
COPY --from=app /app/package.json ./package.json
ENV NODE_ENV=production TZ=Europe/Zurich
ENTRYPOINT []
CMD ["node", "dist/backup-worker.js"]

# Caddy mit Modulen: replace-response (eigenes CSS in Beszel, services/beszel/site.caddy), Coraza mit OWASP CRS
# (Web-Firewall) und MaxMind-Geolocation (GeoIP, Datenbank vom Host) – Sicherheit des eigenen Servers (17.12.2026)
FROM caddy:2-builder AS caddy
RUN xcaddy build --with github.com/caddyserver/replace-response --with github.com/corazawaf/coraza-caddy/v2 --with github.com/porech/caddy-maxmind-geolocation

FROM ${CADDY_IMAGE} AS web
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY --from=build /src/apps/web/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
