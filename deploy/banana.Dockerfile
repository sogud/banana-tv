FROM drdon1234/hentai-park@sha256:92f9c8eaf90a4a62f98ad565da972b0c0cadafbf47c49adb891a6292638efcd3
USER root
ENTRYPOINT []
WORKDIR /opt/banana
RUN sed -i "s|http://deb.debian.org|https://deb.debian.org|g" /etc/apt/sources.list.d/debian.sources && apt-get update -qq && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --chown=node:node package.json pnpm-workspace.yaml pnpm-lock.yaml ./
RUN npm install -g pnpm@11.3.0 --ignore-scripts --no-audit --no-fund && pnpm install --prod --ignore-scripts --frozen-lockfile && mkdir -p /data && chown node:node /data
COPY --chown=node:node apps/server/ apps/server/
COPY --chown=node:node apps/web/ apps/web/
COPY --chown=node:node packages/ packages/
COPY --chown=node:node tools/source-sync/ tools/source-sync/
COPY --chown=node:node tools/source-check/ tools/source-check/
COPY --chown=node:node desktop/m3u.js desktop/cms.js desktop/
COPY --chown=node:node apps/tv/src/main/res/raw/mountain_loop.mp4 apps/tv/src/main/res/raw/
COPY --chown=node:node apps/tv/src/main/res/drawable-nodpi/mountain_poster.jpg apps/tv/src/main/res/drawable-nodpi/
COPY --chown=node:node WALLPAPERS.md ./
USER node
ENV BANANA_HOST=0.0.0.0 BANANA_DB=/data/library.sqlite
EXPOSE 18787
HEALTHCHECK --interval=20s --timeout=4s --start-period=10s CMD node -e "fetch('http://127.0.0.1:18787/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","apps/server/main.mjs"]
