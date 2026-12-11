# Browser worker: setup

The browser worker runs auto tests. The API server puts each run (scheduled,
or Run now) on a queue in Postgres; a worker claims it, runs it in its own
browser, and writes the result back. You can run one worker or many, on any
machine that can reach the database.

You don't need a separate worker to start with: by default the API server has
one built in (`AUTO_TEST_WORKER=embedded`). Run separate workers when you want
browsers off the API machine, more runs at once, or workers in another place.

## How it fits together

```
 Browser ──► API server ──► Postgres (checks, monitors, browser_jobs queue)
                │                          ▲
                │  AUTO_TEST_WORKER=external│ claims jobs, writes results
                ▼                          │
        Artefact store ◄──────────── Browser worker(s)
   (screenshots, videos)               (Chromium, Firefox, WebKit)
```

- The API and every worker must share **the same database, the same
  `SECRETS_ENCRYPTION_KEY`, and the same artefact store**. A worker with a
  different key can't read the team's secrets or AI key; one with a different
  store writes screenshots the API can't serve.
- A worker needs outbound access to the sites it tests, to the database, to
  the artefact store, and to the teams' AI provider (for triage before
  alerts). It needs no inbound access at all.

## Settings

The worker reads the same environment as the API (from `.env` when present;
real environment variables win).

| Variable | Default | What it does |
| --- | --- | --- |
| `DATABASE_URL` | — | The API's Postgres. Required. Add `?sslmode=disable` only for a local database. |
| `SECRETS_ENCRYPTION_KEY` | — | The API's key. Required for secrets, AI triage and alerts' AI verdicts. |
| `AUTO_TEST_BROWSERS` | `chromium` | Engines to run: `chromium`, `firefox`, `webkit`. Each needs memory and disk; use only what your auto tests use. |
| `AUTO_TEST_MAX_CONCURRENT_RUNS` | `1` | Runs at once on this worker. About one per CPU core and 1 GB of memory. |
| `AUTO_TEST_PER_TEAM` | `2` | Runs one team may have going at once, across all workers. |
| `AUTO_TESTS_ALLOW_PRIVATE_NETWORK` | `0` | Keep `0` anywhere but local development: it stops auto tests reaching your own network, including a cloud's metadata service (`169.254.169.254`). |
| `WORKER_MEMORY_LIMIT_MB` | the machine's memory | The worker's memory budget when it isn't in a container with a memory limit (in one, the container's limit is used). See **Guards**. |
| `WORKER_MAX_RUNS_PER_BROWSER` | `200` | Runs a browser process serves before it's replaced. |
| `WORKER_JOB_TIMEOUT_SECONDS` | `600` | The most one job may take before it's stopped. |
| `WORKER_HEALTH_PORT` | — (`8080` in the image) | Serves `GET /healthz`: 200 while polling normally, 503 when stuck or stopping. |
| `ARTIFACT_STORE` | `disk` | `disk`, `s3` or `none`. |
| `ARTIFACTS_DIR` | `.artifacts` | For `disk`: only works when the API reads the same directory (same machine or a shared volume). |
| `S3_BUCKET`, `AWS_REGION`, `S3_PREFIX`, `S3_ENDPOINT` | — | For `s3`. Any S3-compatible store works with `S3_ENDPOINT` (Cloudflare R2, Backblaze B2, MinIO, Hetzner); credentials come from the standard AWS variables or the machine's role. |

On the **API server**, set `AUTO_TEST_WORKER=external` so it only queues runs
and leaves them to the workers. Keep its own `AUTO_TESTS_ENABLED=1` for now:
"Describe it", "Suggest a fix" and the recorder still use a browser in the API
process.

The `/demo` playground's guest runs also happen on the **API server**, on a
browser runner of their own (its own Chromium and slots, separate from the
`AUTO_TEST_MAX_CONCURRENT_RUNS` ones), so they never hold up saved monitors.
Settings for the API server:

| Variable | Default | What it does |
| --- | --- | --- |
| `DEMO_MAX_CONCURRENT_RUNS` | `1` | Guest runs at once. Others are told the demo is busy (503) rather than queued. Budget about 1 GB of memory per run on top of the API's own. |
| `DEMO_RUNS_PER_IP_PER_HOUR` | `10` | Guest runs one client address may start in an hour (IPv6 counted per /64). Past it the API answers 429 with `retryAfterSeconds`. Counted per API server. |
| `TRUSTED_PROXY_HOPS` | `0` | How many proxies of yours sit in front of the API. With `0` the socket's address is used and `X-Forwarded-For` is ignored; behind one load balancer, set `1`. Never set it higher than the proxies you run, or clients can choose their own address. |

## Option A: Docker (recommended)

The image is `docker/worker.Dockerfile`: Node 24 on Debian 12, the browsers
at the version pinned in `pnpm-lock.yaml`, running as a non-root user. It
builds for x86-64 and ARM64 (Graviton) alike.

```sh
# On the machine (or build elsewhere for its architecture with --platform)
docker build -f docker/worker.Dockerfile -t ferrit-worker .
# Only the browsers you use, to keep the image small:
docker build -f docker/worker.Dockerfile --build-arg BROWSERS="chromium" -t ferrit-worker .

docker run -d --name ferrit-worker --restart unless-stopped \
  --env-file /etc/ferrit/worker.env \
  --stop-timeout 330 \
  --shm-size 512m \
  --memory 1800m \
  ferrit-worker
```

- `--stop-timeout 330`: on stop, the worker takes no new jobs and lets runs in
  progress finish (up to 5 minutes) before exiting. Anything cut off goes back
  on the queue for another worker.
- `--shm-size 512m`: Chromium uses shared memory; Docker's default 64 MB makes
  it crash on heavy pages.
- `--memory 1800m`: the container's limit, which the worker reads and stays
  under (see **Guards**). `docker inspect --format '{{.State.Health.Status}}'
  ferrit-worker` shows the health check.
- To try it locally against the Docker Postgres: `docker compose --profile
  worker up --build worker`, with the API started with
  `AUTO_TEST_WORKER=external`.

## Option B: directly on the machine

```sh
# Node 24 or later (runs the TypeScript directly), and pnpm through corepack
corepack enable
git clone <your ferrit repository> /opt/ferrit && cd /opt/ferrit
pnpm install --frozen-lockfile
sudo pnpm exec playwright install-deps chromium   # system libraries, once
pnpm exec playwright install chromium            # the browser itself
```

A systemd unit, `/etc/systemd/system/ferrit-worker.service`:

```ini
[Unit]
Description=Ferrit browser worker
After=network-online.target
Wants=network-online.target

[Service]
User=ferrit
WorkingDirectory=/opt/ferrit
EnvironmentFile=/etc/ferrit/worker.env
ExecStart=/usr/bin/node server/worker.ts
Restart=always
RestartSec=5
# Let runs in progress finish on stop (the worker drains for up to 5 minutes).
KillSignal=SIGTERM
TimeoutStopSec=330
MemoryMax=2000M
Environment=WORKER_MEMORY_LIMIT_MB=1800
Environment=WORKER_HEALTH_PORT=8080

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload && sudo systemctl enable --now ferrit-worker
journalctl -u ferrit-worker -f
```

## Guards

The worker protects itself, so one bad run or a slow leak can't take it down:

| Problem | What the worker does |
| --- | --- |
| A run hangs (a page or browser stops responding) | Every run stops itself at its time limit (2 minutes by default, 5 at most). If the browser doesn't come back 30 seconds after that, the run fails with "The browser stopped responding" and that browser is replaced. A whole job (run, saving, alert triage) has a hard deadline too, `WORKER_JOB_TIMEOUT_SECONDS`; past it the job fails and the browsers are replaced. |
| A browser crashes | It's never handed out again; the next run starts a fresh one. |
| Browsers slowly use more memory | Each browser process is replaced after `WORKER_MAX_RUNS_PER_BROWSER` runs (once its runs in progress end). |
| Memory runs low | At 80% of the limit the worker takes no new runs (others are left for other workers, or wait); at 90% it also replaces its browsers to give back what they've built up. The limit is the container's memory limit, else `WORKER_MEMORY_LIMIT_MB`, else the machine's memory; usage is the container's, or this process and the browsers it started. |
| The worker stalls past its claim (90 seconds) | Another worker takes the job over, and this one stops its run when it notices, so a test never runs twice. |
| Shutdown (SIGTERM) | It stops taking runs, lets those in progress finish for up to 5 minutes, then hands any still going straight back to the queue for another worker. |
| A crash in the worker itself | It logs the error and exits, so Docker, systemd or ECS restarts it; its jobs go back on the queue when their claims lapse. |
| Stuck without crashing | `/healthz` turns 503 when it hasn't polled for 30 seconds; the image's `HEALTHCHECK` (or your orchestrator's) restarts it. |

Set a hard memory limit outside the worker as well (`docker run --memory`,
systemd `MemoryMax`, the ECS task size), a little above what you give the
worker, so the operating system is the backstop.

## Checking it works

The log shows `browser worker started (1 at once)`, then a line per job:
`worker=<host-pid-id> job=<id> monitor=<id> attempt=1`. Press **Run now** on an
auto test: it should finish in about the time the run takes. In the database:

```sql
-- What's waiting, running and recently finished
SELECT status, count(*) FROM browser_jobs GROUP BY status;
-- Which workers are running what, and until when their claims last
SELECT worker_id, monitor_id, started_at, lease_until FROM browser_jobs WHERE status = 'running';
```

Run now reports "No browser worker picked it up in time. Is a worker running?"
when nothing claims a job within 6 minutes.

## Sizing

Each run is one browser context: roughly 300–600 MB of memory and a burst of
CPU while pages load, more with video recording (every run is recorded; only
failures keep the video). The worker process itself uses about 150 MB.

| Machine | Concurrent runs | Notes |
| --- | --- | --- |
| 2 GB, 2 vCPU | 1 | Chromium only; add swap |
| 4 GB, 2 vCPU | 2 | |
| 8 GB, 4 vCPU | 4 | Room for Firefox and WebKit too |

Throughput, not concurrency, is what usually matters: 30 auto tests every 15
minutes, at about 20 seconds each, is 2 runs a minute, which one slot handles
with room to spare. Add workers (on any machine) rather than one huge one: if a
worker dies, the others pick up its jobs.

### On an AWS t4g.small

Yes, for a small installation, with care. A t4g.small has 2 Graviton (ARM64)
vCPUs and 2 GiB of memory, and is burstable: it earns CPU credits at a 20%
per-vCPU baseline and spends them when busy.

- **Run the worker on its own**, not with the API and Postgres on the same
  instance: three of them will not fit in 2 GiB.
- `AUTO_TEST_MAX_CONCURRENT_RUNS=1`, `AUTO_TEST_BROWSERS=chromium`, and
  `--build-arg BROWSERS="chromium"` for the image.
- `--memory 1700m` on the container (or `WORKER_MEMORY_LIMIT_MB=1700` without
  Docker), leaving room for the operating system: the worker stops taking runs
  at 80% of that and replaces its browsers at 90%.
- Add 2 GB of swap as a cushion for heavy pages:
  `sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile`
  (and add it to `/etc/fstab`).
- **CPU credits decide how many runs it can sustain.** Browser runs are short
  bursts at close to a full vCPU. At the baseline it can sustain very roughly
  one 20–30 second run every minute or two; more than that spends credits. T4g
  instances default to *unlimited* mode, so they don't slow down when credits
  run out, they bill the extra; watch `CPUSurplusCreditsCharged` in
  CloudWatch, and move to a t4g.medium (4 GiB, same CPU) or a non-burstable
  instance if it's always in surplus.
- Docker on EC2: the instance metadata service is blocked for auto tests by
  Ferrit's private-network rule; also set the instance's IMDSv2 hop limit to 1
  so containers can't use the instance role unless you mean them to (for S3,
  give the worker its own credentials or raise the limit to 2 deliberately).

These figures are estimates: measure with your own auto tests (`docker stats`,
or `systemd-cgtop`) before relying on them.

## Troubleshooting

- **Runs fail with "couldn't start"**: the browser or its system libraries are
  missing. Rebuild the image, or rerun `playwright install-deps` and
  `playwright install` for the engines in `AUTO_TEST_BROWSERS`.
- **Secrets are blank, or triage never happens**: the worker's
  `SECRETS_ENCRYPTION_KEY` differs from the API's.
- **Screenshots or videos 404 in the app**: the worker and the API use
  different artefact stores (two machines with `ARTIFACT_STORE=disk`). Use S3.
- **Jobs pile up as `queued`**: no worker is running, or every team is at its
  `AUTO_TEST_PER_TEAM` limit; add workers or raise the limit.
- **A job was retried**: its worker stopped renewing its claim (crashed, or
  froze for over 90 seconds). It's run once more, then marked failed.
