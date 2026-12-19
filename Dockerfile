FROM docker.io/library/node:22-bookworm-slim AS build

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1 \
    PUPPETEER_CACHE_DIR=/opt/puppeteer \
    PUPPETEER_SKIP_CHROME_HEADLESS_SHELL_DOWNLOAD=true

RUN apt-get update && apt-get install -y \
    --no-install-recommends \
    ca-certificates openssl unzip \
    && rm -rf /var/lib/apt/lists/*

COPY . .

RUN npm ci --no-audit --no-fund

RUN CHROME="$(node --input-type=module -e "import puppeteer from 'puppeteer'; console.log(await puppeteer.executablePath())")" \
    && test -x "$CHROME" \
    && ln -s "$CHROME" /opt/puppeteer/chrome-executable

RUN npm run build -- --concurrency=1

RUN test -f apps/web/.next/standalone/apps/web/server.js

FROM docker.io/library/node:22-bookworm-slim AS runtime

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    PUPPETEER_CACHE_DIR=/opt/puppeteer \
    CHROME_PATH=/opt/puppeteer/chrome-executable

RUN apt-get update && apt-get install -y \
    --no-install-recommends \
    ca-certificates openssl \
    fonts-liberation fonts-noto-core fonts-noto-cjk \
    fonts-noto-color-emoji \
    libasound2 libatk-bridge2.0-0 libatk1.0-0 \
    libcairo2 libcups2 libdbus-1-3 libexpat1 \
    libfontconfig1 libgbm1 libglib2.0-0 libgtk-3-0 \
    libnspr4 libnss3 libpango-1.0-0 \
    libpangocairo-1.0-0 libx11-6 libx11-xcb1 \
    libxcb1 libxcomposite1 libxdamage1 libxext6 \
    libxfixes3 libxrandr2 libxshmfence1 \
    libxkbcommon0 libdrm2 libxrender1 libxss1 \
    libxtst6 libxi6 libxcursor1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=build --chown=node:node \
    /app/apps/web/.next/standalone /app/

COPY --from=build --chown=node:node \
    /app/apps/web/.next/static /app/apps/web/.next/static

COPY --from=build --chown=node:node \
    /app/apps/web/public /app/apps/web/public

COPY --from=build /opt/puppeteer /opt/puppeteer

WORKDIR /app/apps/web

USER node

EXPOSE 3000

CMD ["node", "server.js"]
