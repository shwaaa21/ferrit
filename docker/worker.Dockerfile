# The browser worker (J5): runs queued auto tests with its own browsers.
#   docker build -f docker/worker.Dockerfile -t ferrit-worker .
#   docker run --env-file .env -e AUTO_TEST_WORKER=external ferrit-worker
# Give it about 1 GB of memory and one CPU per concurrent run
# (AUTO_TEST_MAX_CONCURRENT_RUNS). It stops claiming on SIGTERM and lets runs in
# progress finish for up to 5 minutes, so allow that as the stop timeout.
FROM node:24-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    CI=1

RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod=false --ignore-scripts

# Browsers and their system libraries, at the version pinned in the lockfile.
ARG BROWSERS="chromium"
RUN pnpm exec playwright install --with-deps ${BROWSERS} && rm -rf /var/lib/apt/lists/*

COPY tsconfig*.json ./
COPY src ./src
COPY server ./server

# Never root at run time.
RUN useradd --create-home ferrit && chown -R ferrit /app /ms-playwright
USER ferrit

STOPSIGNAL SIGTERM
CMD ["node", "server/worker.ts"]
