# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, etc.) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Redis:** `docker compose exec redis redis-cli ping` — expect `PONG`
- **MinIO:** `curl -s -o /dev/null -w '%{http_code}\n' http://localhost:9000/minio/health/live` — expect `200`
- **Video worker:** `docker compose logs --tail 20 video-worker` — expect `Waiting for videos`

`docker compose up -d` also starts the `video-worker`: it is background infrastructure, not the application server.

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# First time only: create the environment file and fill in STORAGE_ACCESS_KEY
# (3+ characters) and STORAGE_SECRET_KEY (8+). Any local value works: MinIO is
# created with them. Prefer letters and numbers only.
cp .env.example .env

# Start containers
docker compose up -d

# Install dependencies (first time only)
docker compose exec nestjs-api npm install

# Create the database schema (first time, and whenever a migration is added)
docker compose exec nestjs-api npm run migration:run

# First time only: start the worker again, now with dependencies and schema
docker compose restart video-worker

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000`
- `video-worker` — processes videos with FFmpeg; same code and image as the API, no port
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube`
- `redis` — Redis 8, the BullMQ queue; reachable only inside the Compose network
- `minio` — S3-compatible storage, port `9000` (API) and `9001` (console)
- `mailpit` — captures the e-mails, port `8025` (UI) and `1025` (SMTP)

Without `node_modules` the worker exits and keeps restarting; that is expected until `npm install` has run.

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs db
docker compose logs video-worker

# Tear down the entire environment. The database has no named volume, so its
# data is lost; videos and queue survive unless -v is added
docker compose down
```

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build
npm run start:worker                     # Run the compiled worker (the container uses start:worker:dev)

npm run migration:run                    # Apply pending migrations
npm run openapi:export                   # Build and regenerate openapi.json (after changing an endpoint or DTO)

npm test                                 # Unit tests
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests (always with --runInBand)

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose exec db pg_isready -U streamtube
curl http://localhost:3000
```

### Test execution

Integration and e2e suites share a single test database. They **must** be run with `--runInBand`:

```bash
docker compose exec nestjs-api npm test -- --runInBand
docker compose exec nestjs-api npm run test:e2e   # already configured
```

Stop the worker first and start it again afterwards. Tests and worker share the database, so its periodic tasks could change rows in the middle of a test:

```bash
docker compose stop video-worker
# ... run the suites ...
docker compose start video-worker
```

Tests use the real PostgreSQL, Redis and MinIO. Jobs go to queues with the `test` prefix and files to separate buckets (`src/test/setup-env.ts`), so they never reach the development queue or files.

The 10 GB limit is verified on demand, outside the suites, from the **host** and with the worker running. It needs about 20 GB of free disk and removes everything it creates:

```bash
scripts/verify-large-upload.sh        # about 10 GB
scripts/verify-large-upload.sh 300    # smaller, size in MiB
```

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["dotenv/config"]` — without this, `.env` is not loaded inside the Jest process. `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## Videos

Covers upload, processing, playback and download (Phase 03). Decisions: `docs/decisions/technical-decisions-phase-03-videos.md`. Plan and contracts: `docs/phases/phase-03-videos/phase-03-videos.md`.

### Flow

1. `POST /videos` creates the draft and opens a multipart upload in the storage.
2. The client asks for part URLs in batches and sends each part **straight to MinIO** with `PUT`. After an interruption it lists the received parts and sends only the missing ones.
3. `POST /videos/:publicId/upload/complete` checks the parts and the size, sets the video to `processing` and publishes a job.
4. The worker reads duration and dimensions with `ffprobe`, creates the thumbnail with `ffmpeg` and sets the video to `ready` or `failed`.
5. Playback and download answer `302` to a temporary storage URL; `Range` requests are served by the storage.

**Invariant:** video bytes never pass through the API. Do not add endpoints that receive or relay the file.

### Endpoints

| Method and route | Access | Purpose |
|---|---|---|
| `POST /videos` | authenticated | Start an upload |
| `POST /videos/:publicId/upload/part-urls` | owner | Sign up to 100 part URLs |
| `GET /videos/:publicId/upload/parts` | owner | List the parts already received |
| `POST /videos/:publicId/upload/complete` | owner | Finish the upload and start processing |
| `DELETE /videos/:publicId/upload` | owner | Cancel the upload and remove the draft |
| `GET /videos/:publicId` | public, optional token | Status, metadata and thumbnail URL |
| `GET /videos/:publicId/stream` | public, optional token | Redirect to play |
| `GET /videos/:publicId/download` | public, optional token | Redirect to download |

- Optional token: no token means anonymous, a valid one identifies the owner, an invalid one is `401`.
- Until a video is `ready` only its owner can see it; anyone else gets `404`. The owner gets `409` when trying to play or download it early. These rules live in `VideoAccessPolicy`; do not repeat them elsewhere.
- Errors use `{ statusCode, error, message }`. Known gap: `401` from the global guard and `429` come from NestJS without `error`, in every module.
- Limits per minute: 60, and 120 for `/stream`. They count per user when there is a valid token, otherwise per IP.

### Status

`draft` → `processing` → `ready` | `failed`. `failure_reason` is only shown to the owner: `INVALID_MEDIA`, `UNSUPPORTED_FORMAT` or `PROCESSING_FAILED`.

### Limits

MP4 or WebM, up to 10 GiB, in parts of 16 MiB. An unfinished upload is discarded after 24 hours. Values live in `src/videos/videos.constants.ts`.

### Modules

| Folder | Responsibility |
|---|---|
| `src/videos/` | Entity, endpoints, upload, access policy, publishing jobs |
| `src/videos/processing/` | Job consumer; loaded only by the worker |
| `src/videos/maintenance/` | Periodic tasks; loaded only by the worker |
| `src/media/` | Runs `ffprobe` and `ffmpeg` |
| `src/storage/` | S3 client: multipart, signed URLs, objects |
| `src/queue/` | BullMQ connection |
| `src/worker.ts`, `src/worker.module.ts` | Worker entry point |

### Worker

- It does not reload by itself: after changing code it uses, run `docker compose restart video-worker`.
- On start it creates the `videos` and `thumbnails` buckets. In a new environment, uploads work only after its first successful start.
- Temporary errors are tried 3 times, with growing waits from 10 seconds; an invalid file fails at once.
- Every 5 minutes it publishes again videos stuck in `processing` for more than 15 minutes; every hour it removes abandoned uploads.
- Jobs may be delivered more than once, so processing must stay idempotent.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` | required | MinIO credentials |
| `STORAGE_ENDPOINT` | `http://minio:9000` | Address used by API and worker, inside Compose |
| `STORAGE_PUBLIC_ENDPOINT` | `http://localhost:9000` | Address used only to sign the URLs that the browser opens |
| `STORAGE_REGION` | `us-east-1` | Region used in signatures |
| `STORAGE_VIDEOS_BUCKET`, `STORAGE_THUMBNAILS_BUCKET` | `videos`, `thumbnails` | Private buckets |
| `REDIS_HOST`, `REDIS_PORT` | `redis`, `6379` | Queue connection |
| `QUEUE_PREFIX` | `streamtube` | Prefix of the queue keys |

`STORAGE_PUBLIC_ENDPOINT` is the one exception to the "never `localhost`" rule: it is opened by the browser, not by a container.

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.
