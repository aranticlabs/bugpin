# Architecture Overview

Quick reference for new developers to understand the BugPin codebase structure.

## Directory Structure

```
apps/
├── console/                # React Admin Console
│   ├── src/                # Pages, components, contexts, hooks and API client
│   ├── public/             # Branding and image assets
│   └── tests/
├── core/                   # Bun + Hono backend
│   ├── src/                # Routes, services, database and storage
│   └── tests/
├── portal/                 # React Reporter Portal
│   ├── src/                # Pages, portal API client, auth, branding and locales
│   └── tests/
└── widget/                 # Preact embeddable widget
    ├── src/                # Capture, annotation, report submission and offline queue
    ├── scripts/            # Widget build and release scripts
    └── tests/
packages/
├── shared/                 # Types and helpers (@shared/*)
│   ├── src/
│   └── tests/
└── shared-ui/              # React components, styles and theme helpers (@shared-ui/*)
    ├── src/
    └── tests/
tools/                      # CI and release scripts, with tests in tools/tests/
tests/
├── integration/            # Tests spanning applications
├── deploy/                 # Deployment configuration and live nginx tests
└── release/                # Widget package verification
ee/                         # Enterprise Edition (git submodule)
```

## Tech Stack

| Component       | Technology                                |
| --------------- | ----------------------------------------- |
| Server          | Bun runtime, Hono framework, Zod          |
| Database        | SQLite (single file)                      |
| Admin Console   | React 19, Vite, TanStack Query, shadcn/ui |
| Reporter Portal | React 19, Vite, TanStack Query, shared UI |
| Widget          | Preact, Shadow DOM, idb                   |
| Auth            | Session-based, bcrypt, passkeys, TOTP 2FA |

## Data Flow

```
Client Request
     ↓
[Middleware] → Auth, rate limiting, validation
     ↓
[Route] → Parse request, call service
     ↓
[Service] → Business logic, validation, Result<T>
     ↓
[Repository] → SQLite queries
     ↓
[Database] → data/bugpin.db
```

## Key Directories

### Core (`apps/core/src/`)

Core is the backend for both Community Edition and Enterprise Edition.

| Directory                | Purpose                                                       |
| ------------------------ | ------------------------------------------------------------- |
| `routes/`                | HTTP request handlers. Thin layer that delegates to services. |
| `services/`              | Business logic. Returns `Result<T>` types.                    |
| `database/repositories/` | Data access. SQLite queries only.                             |
| `database/migrations/`   | SQL schema migrations.                                        |
| `storage/`               | File system operations (uploads).                             |
| `middleware/`            | Request processing (auth, validation, rate limiting).         |
| `utils/`                 | Shared utilities (Result, ID generation, logger, EE hooks).   |

### Admin Console (`apps/console/src/`)

The Admin Console is served at `/console/`. In the standard Compose deployment, `bugpin-console` serves its static files and proxies API requests to `bugpin-core`.

| Directory     | Purpose                                                   |
| ------------- | --------------------------------------------------------- |
| `pages/`      | Route-level page components.                              |
| `components/` | Reusable UI components, built on shadcn/ui in `ui/`.      |
| `contexts/`   | React context providers (`useAuth`, branding, theme).     |
| `hooks/`      | Custom React hooks (`useSettings`, `useDashboard`).       |
| `lib/`        | Framework-free helpers (formatting, exports, API errors). |
| `api/`        | API client functions.                                     |

### Reporter Portal (`apps/portal/`)

The Reporter Portal has its own Vite entry point and API client for `/api/portal`. Its pages, sign-in flows and branding live in `apps/portal/src/`. Component and integration tests live in `apps/portal/tests/`.

### Shared presentation (`packages/shared-ui/src/`)

The Admin Console and Reporter Portal import UI primitives, the report board, media viewers, styles and theme helpers through `@shared-ui/*`. App-specific data fetching, permissions and drag-and-drop behavior belong to the consuming frontend.

### Widget (`apps/widget/src/`)

| Directory     | Purpose                                      |
| ------------- | -------------------------------------------- |
| `components/` | Widget UI (launcher button, dialog, panels). |
| `capture/`    | Screenshot capture and screen recording.     |
| `annotate/`   | Annotation canvas.                           |
| `api/`        | Report submission.                           |
| `storage/`    | IndexedDB for offline queue and drafts.      |
| `i18n/`       | Widget locales and language detection.       |

## Widget Constraints

- Bundle size: ≤225KB gzipped (IIFE bundle, the one customers embed), enforced by `bun run check:widget-size`
- No external runtime dependencies
- Shadow DOM for CSS isolation
- Offline-first with IndexedDB queue
- ES2020 browser target

## Runtime Data

```
data/
├── bugpin.db              # SQLite database
└── uploads/               # User files
    ├── screenshots/
    ├── attachments/
    ├── avatars/
    └── branding/
```

This directory is git-ignored and created at runtime.
