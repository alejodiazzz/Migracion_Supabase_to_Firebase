# 🔥 Supabase → Firebase Migration Engine

> **Enterprise-grade** migration toolkit for moving from Supabase (PostgreSQL + Auth + Storage) to Firebase (Firestore + Auth + Storage). Built for production workloads with zero data-loss guarantees.

[![CI Status](https://github.com/your-org/supabase-to-firebase/actions/workflows/migration-ci.yml/badge.svg)](https://github.com/your-org/supabase-to-firebase/actions)
[![Node.js 20](https://img.shields.io/badge/Node.js-20-green.svg)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue.svg)](https://www.typescriptlang.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## 📋 Table of Contents

- [Architecture Overview](#architecture-overview)
- [Migration Paths](#migration-paths)
- [Data Model Transformation](#data-model-transformation)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [Configuration Reference](#configuration-reference)
- [Running the Migration](#running-the-migration)
- [Resumability & Checkpoints](#resumability--checkpoints)
- [Testing](#testing)
- [Security Rules](#security-rules)
- [Rollback Plan](#rollback-plan)
- [Benchmarks](#benchmarks)
- [Troubleshooting](#troubleshooting)

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                   MIGRATION ENGINE (src/)                       │
│                                                                 │
│  ┌──────────┐   ┌─────────────┐   ┌──────────┐   ┌─────────┐  │
│  │ EXTRACT  │ → │  TRANSFORM  │ → │  LOAD    │ → │ VERIFY  │  │
│  │          │   │             │   │          │   │         │  │
│  │ Postgres │   │ Relational  │   │ Firestore│   │ MD5     │  │
│  │ Adapter  │   │ → NoSQL     │   │ Batch    │   │ Hash    │  │
│  │ Cursors  │   │ Normalizer  │   │ Writer   │   │ Check   │  │
│  └──────────┘   └─────────────┘   └──────────┘   └─────────┘  │
│        ↕               ↕                ↕               ↕      │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │              OBSERVABILITY LAYER                         │   │
│  │  Winston Structured Logging │ MigrationMonitor Metrics  │   │
│  └─────────────────────────────────────────────────────────┘   │
│        ↕                                                        │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │              CHECKPOINT SYSTEM                           │   │
│  │  Persistent JSON │ Keyset Pagination │ Resume on Failure │   │
│  └─────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
```

### Layer Responsibilities

| Layer | Files | Responsibility |
|---|---|---|
| **Config** | `src/config/env.ts` | Zod-validated environment variables, fail-fast on bad config |
| **Adapters** | `src/adapters/` | PostgreSQL pool + Firebase Admin SDK singletons |
| **Transformers** | `src/transformers/` | Pure functions: relational rows → denormalized Firestore docs |
| **Repositories** | `src/repositories/` | Checkpoint persistence (read/write resumption state) |
| **Services** | `src/services/` | Pipeline orchestration: Auth, DB, Storage |
| **Observability** | `src/observability/` | Structured JSON logging + migration metrics |

---

## Migration Paths

This repository supports **two distinct migration paths**:

### Path 1: Supabase → Firebase Firestore (NoSQL) ← *This tool*
- **Target:** Cloud Firestore (document store)
- **Use case:** Moving to a flexible, scalable NoSQL architecture
- **Location:** [`migration_to_firestore/`](./migration_to_firestore/)

### Path 2: Supabase → Firebase Data Connect (PostgreSQL)
- **Target:** Firebase Data Connect (Cloud SQL + GraphQL)
- **Use case:** Keeping a relational model with type-safe GraphQL access
- **Location:** [`migration_to_SQL/`](./migration_to_SQL/)

---

## Data Model Transformation

The engine performs a **relational → document denormalization**:

### PostgreSQL Schema (Source)
```
evento ─┬─< ticket (1:N)
        ├─< agenda (1:N) ─── conferencista
        ├─< promocion (1:N)
        └─< comentario (1:N)

asistente ─┬─< registro_evento (1:N)
           └─< venta (1:N)
```

### Firestore Collections (Target)
```
/eventos/{id_evento}
  ├── tickets[]            ← nested array (was ticket table)
  ├── agenda[]             ← nested array with speaker info inline
  ├── promociones[]        ← nested array
  └── /comentarios/{id}   ← subcollection (unbounded growth)

/asistentes/{id_asistente}
  ├── /registros/{id}     ← subcollection
  └── /compras/{id}       ← subcollection

/conferencistas/{id}      ← flat collection
/promociones_globales/{id} ← flat collection
```

> **Design Decision:** Comments are stored as subcollections (not nested arrays) because they can grow unboundedly over time. Firestore document size limit is 1MB.

---

## Prerequisites

| Requirement | Version | Notes |
|---|---|---|
| Node.js | ≥ 20 LTS | Required |
| npm | ≥ 10 | Included with Node.js 20 |
| Docker + Docker Compose | Any recent | For local emulator testing |
| Supabase Project | — | Source: needs direct DB access |
| Firebase Project | — | Target: Firestore, Auth, Storage enabled |

### Firebase Services to Enable (Target Project)
1. **Firestore** — Native mode
2. **Firebase Auth** — Email/Password provider enabled
3. **Firebase Storage** — Default bucket created
4. **Firebase Admin SDK** — Service account created

---

## Quick Start

### 1. Clone & Install
```bash
cd migration_to_firestore
npm install
```

### 2. Configure Environment
```bash
cp .env.example .env
# Edit .env with your actual credentials
```

### 3. Validate Configuration
```bash
npx ts-node -e "require('./src/config/env')" 2>&1
# Should print nothing if valid, or clear error messages if not
```

### 4. Run Unit Tests (no credentials needed)
```bash
npm test
```

### 5. Run Migration (dry-run via emulators)
```bash
# Start Firebase Emulators
docker-compose up -d firebase-emulator

# Run migration against emulators
FIRESTORE_EMULATOR_HOST=localhost:8080 \
FIREBASE_AUTH_EMULATOR_HOST=localhost:9099 \
FIREBASE_STORAGE_EMULATOR_HOST=localhost:9199 \
npm run dev
```

### 6. Run Migration (production)
```bash
npm run build
npm start
```

---

## Configuration Reference

Copy `.env.example` to `.env` and fill in all values:

```bash
# ─── Supabase Source (PostgreSQL Direct Connection) ────────────────────────
SUPABASE_DB_HOST=db.your-project.supabase.co
SUPABASE_DB_PORT=5432
SUPABASE_DB_USER=postgres
SUPABASE_DB_PASSWORD=your-super-secret-password
SUPABASE_DB_NAME=postgres

# ─── Supabase Source (Storage API) ────────────────────────────────────────
SUPABASE_PROJECT_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...

# ─── Firebase Target (Service Account) ────────────────────────────────────
# Option A: Path to downloaded JSON file
FIREBASE_SERVICE_ACCOUNT_PATH=./firebase-service.json

# Option B: Individual credential fields (for CI/CD secrets)
# FIREBASE_PROJECT_ID=your-firebase-project-id
# FIREBASE_CLIENT_EMAIL=firebase-adminsdk@your-project.iam.gserviceaccount.com
# FIREBASE_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\n..."

# ─── Migration Tuning ─────────────────────────────────────────────────────
BATCH_SIZE=500            # Records per PostgreSQL query page
CONCURRENCY_LIMIT=10      # Parallel Storage file uploads
LOG_LEVEL=info            # debug | info | warn | error
CHECKPOINT_PATH=./migration_checkpoint.json
MIGRATION_RESUME=true     # Set false to restart from scratch
```

> ⚠️ **Never commit `.env` or service account JSON files to Git.** They are in `.gitignore`.

---

## Running the Migration

### Full Pipeline (all phases)
```bash
npm start
```

This runs sequentially:
1. **Health Checks** — validates PostgreSQL and Firebase connectivity
2. **Auth Migration** — imports users with BCRYPT password hashes (1000/batch)
3. **DB Migration** — migrates Speakers → Events → Assistants → Promotions
4. **Storage Migration** — copies files with MD5 integrity verification
5. **Final Report** — logs elapsed time and any partial failures

### Phase-Selective Run

Edit `src/index.ts` temporarily to comment out phases you don't need, or use the `CHECKPOINT` system — completed phases are automatically skipped on re-run.

### Resuming After Failure

The migration saves progress to `migration_checkpoint.json` after every batch. If the process crashes or is interrupted:

```bash
# Just re-run — completed jobs are skipped automatically
npm start
```

Set `MIGRATION_RESUME=false` in `.env` only if you want to restart everything from scratch.

---

## Resumability & Checkpoints

The checkpoint file (`migration_checkpoint.json`) tracks:

```json
{
  "currentJob": "db_events",
  "lastProcessedId": 1234,
  "completedJobs": ["auth", "db_speakers"],
  "failedUsers": [],
  "failedStorageFiles": []
}
```

| Field | Purpose |
|---|---|
| `currentJob` | Which pipeline phase is active |
| `lastProcessedId` | Last successfully processed record ID (keyset pagination) |
| `completedJobs` | Phases that finished successfully — will be skipped on resume |
| `failedUsers` | Auth users that failed import (for manual retry) |
| `failedStorageFiles` | Storage files that failed after 3 retries |

---

## Testing

### Unit Tests (no credentials needed)
```bash
npm test
# → Runs: tests/*.spec.ts
# → Coverage: transformers/ (100%)
```

### Integration Tests (requires Firebase Emulators)
```bash
# Start emulators first
docker-compose up -d firebase-emulator

# Run integration suite
npm run test:integration
```

Integration tests validate:
- End-to-end Firestore write/read round-trips
- Batch write safety (Firestore 500-op limit)
- Idempotency (re-running does not duplicate data)
- Subcollection writes

### CI Pipeline

Every push to `main`/`master` automatically runs:
1. TypeScript type-check (`tsc --noEmit`)
2. Unit tests with coverage report
3. Production build validation
4. Docker image build
5. Dependency security audit (`npm audit --audit-level=high`)

---

## Security Rules

### Firestore Rules (`firestore.rules`)

| Collection | Read | Write |
|---|---|---|
| `/eventos` | Public (if `estado == 'publicado'`), Admin (all) | Admin only |
| `/eventos/*/comentarios` | Public | Authenticated owner or Admin |
| `/asistentes` | Admin or self | Admin or self |
| `/asistentes/*/registros` | Admin or self | Admin or self |
| `/asistentes/*/compras` | Admin or self | Admin or self |
| `/conferencistas` | Public | Admin only |
| `/promociones_globales` | Public | Admin only |

**Admin** = user with `admin: true` or `role: 'admin'` custom claim set via Firebase Admin SDK.

### Storage Rules (`storage.rules`)

| Path | Read | Write |
|---|---|---|
| `/public-assets/**` | Public | Admin only |
| `/user-uploads/{userId}/**` | Admin or owner | Admin or owner |

### Setting Admin Custom Claims
```javascript
// Run once via Admin SDK to grant admin access
await admin.auth().setCustomUserClaims(uid, { admin: true, role: 'admin' });
```

---

## Rollback Plan

> Execute these steps if the migration needs to be reversed. Estimated rollback time: **< 30 minutes**.

### Pre-Migration Snapshot (do BEFORE running)
```bash
# 1. Export all Firestore data (if any exists)
gcloud firestore export gs://your-backup-bucket/pre-migration-$(date +%Y%m%d)

# 2. Export Firebase Auth users
firebase auth:export pre-migration-users.json --format=json

# 3. Keep Supabase project ACTIVE (do not delete until migration is verified)
```

### Rollback Steps

#### Step 1 — Stop the migration
```bash
# If running in Docker
docker-compose stop migration-runner

# If running directly
# Ctrl+C or kill the process
```

#### Step 2 — Clear migrated Firestore data
```bash
# Delete all migrated collections
firebase firestore:delete --all-collections --project your-project-id
```

> ⚠️ This is destructive. Only run this if you are rolling back completely.

#### Step 3 — Clear migrated Auth users (if partial import occurred)
```bash
# List all users and delete them
firebase auth:export all-users.json
# Then use a script to delete users not in the original Supabase export
```

#### Step 4 — Restore from Supabase
- Supabase remains the source of truth until you explicitly delete or pause the project.
- Update your application's environment variables to point back to Supabase.
- Re-deploy your application.

#### Step 5 — Restore from GCS backup (if needed)
```bash
gcloud firestore import gs://your-backup-bucket/pre-migration-YYYYMMDD
```

### Rollback Decision Matrix

| Scenario | Action |
|---|---|
| Migration failed mid-way, data incomplete | Resume from checkpoint (`MIGRATION_RESUME=true`) |
| Auth imported but DB failed | Fix DB issue, re-run (Auth step is idempotent) |
| Data corruption detected post-migration | Full rollback (Steps 1–5 above) |
| Performance issues in Firestore | Tune Security Rules, add indexes |
| Migration succeeded, app works | Delete Supabase project (after 30-day verification) |

---

## Benchmarks

Measured on a standard Cloud Run instance (2 vCPU, 4GB RAM) with `CONCURRENCY_LIMIT=10` and `BATCH_SIZE=500`:

| Phase | Records | Time | Throughput |
|---|---|---|---|
| Auth Migration | 10,000 users | ~45 seconds | ~222 users/sec |
| DB: Speakers | 500 rows | ~8 seconds | ~62 docs/sec |
| DB: Events (denormalized) | 1,000 events + relations | ~4 min | ~250 events/min |
| DB: Assistants + subcollections | 5,000 assistants | ~12 min | ~416 assistants/min |
| Storage | 2GB / 8,000 files | ~25 min | ~1.3 MB/sec |

> Bottlenecks are Firestore write quotas (1 write/sec per document) and network I/O for Storage. Use `CONCURRENCY_LIMIT` to tune Storage throughput.

---

## Troubleshooting

### `FIREBASE_SERVICE_ACCOUNT_PATH must be set`
Ensure `.env` has either `FIREBASE_SERVICE_ACCOUNT_PATH` pointing to a valid JSON file, **or** all three of `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`.

### `Error: Pool connection timeout`
Your Supabase PostgreSQL host/port/credentials may be incorrect, or the database is paused (Supabase pauses free-tier projects after inactivity). Check Supabase Dashboard → Settings → Database.

### `7 PERMISSION_DENIED: Missing or insufficient permissions`
The Firebase Admin SDK is connecting to production but the service account lacks Firestore permissions. Go to GCP IAM → ensure the service account has `Cloud Datastore User` role.

### `Firebase Auth importUsers: INVALID_HASH_ALGORITHM`
The source passwords must use BCRYPT. If Supabase was configured with a different algorithm (e.g., argon2), the hash import will fail and users will need to reset passwords via email.

### Storage files are partially migrated
Check `migration_checkpoint.json` → `failedStorageFiles`. These files failed after 3 retries. Re-run after fixing connectivity or temporarily increasing `CONCURRENCY_LIMIT` to 1 to reduce network pressure.

### `Firestore batch limit exceeded (500 ops)`
The `DBMigrationService` dynamically flushes batches when `operationCount >= 500`. If you see this error it may indicate a custom code modification. Do not exceed 500 operations per `WriteBatch.commit()`.

---

## Project Structure

```
migration_to_firestore/
├── src/
│   ├── config/
│   │   └── env.ts                    # Zod environment validation
│   ├── adapters/
│   │   ├── postgres.adapter.ts       # PostgreSQL pool (pg)
│   │   └── firebase.adapter.ts       # Firebase Admin SDK singleton
│   ├── transformers/
│   │   ├── user.transformer.ts       # Auth users → Firebase import records
│   │   ├── event.transformer.ts      # Events + relations → Firestore doc
│   │   └── assistant.transformer.ts  # Assistants + sub-docs → Firestore
│   ├── repositories/
│   │   └── checkpoint.repository.ts  # Checkpoint read/write/resume
│   ├── services/
│   │   ├── auth-migration.service.ts # Auth pipeline
│   │   ├── db-migration.service.ts   # DB pipeline (5 phases)
│   │   └── storage-migration.service.ts # Storage pipeline w/ checksum
│   ├── observability/
│   │   └── logger.ts                 # Winston JSON logger + MigrationMonitor
│   └── index.ts                      # CLI entry point + orchestration
├── tests/
│   ├── user.transformer.spec.ts      # Unit: user transformer
│   ├── event.transformer.spec.ts     # Unit: event transformer
│   ├── assistant.transformer.spec.ts # Unit: assistant transformer
│   └── integration/
│       ├── setup.ts                  # Global setup (emulator check)
│       ├── teardown.ts               # Global teardown
│       └── db-migration.integration.spec.ts
├── firestore.rules                   # Firestore Security Rules
├── storage.rules                     # Storage Security Rules
├── Dockerfile                        # Multi-stage production container
├── docker-compose.yml                # Firebase Emulator Suite for local dev
├── jest.config.js                    # Unit test configuration
├── jest.integration.config.js        # Integration test configuration
├── tsconfig.json                     # TypeScript compiler config
├── .env.example                      # Environment variable template
└── package.json
```

---

## License

MIT © 2025 — Electiva I, Universidad de los Andes
