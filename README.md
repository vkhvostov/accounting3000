# accounting3000

A lightweight, self-hosted personal and family finance tracker designed to run on a Synology NAS (e.g. DS1522+) over Tailscale.

## Features

- **Family ledger:** shared household categories, shared or personal accounts (`checking`, `savings`, `cash`, `credit_card`, `investment`, `mortgage`, `debt`), cross-member transfers, and author tracking.
- **Multi-currency Net Worth:** household base currency with daily cached FX rates (including EUR, USD, UAH, and major currencies), family-wide overview dashboard, and one-click balance reconciliation.
- **Fast mobile UX:** PWA installable from mobile browsers, Quick-Add form with inline expression calculator (`12.50+4.20`), 1-tap category pills, Today/Yesterday date chips, and editable transfers.
- **Data tools:** transaction search & filtering, JSON import, spreadsheet-safe CSV export, and interactive per-currency charts.
- **Private self-hosting:** single production Next.js container + PostgreSQL 17, closed registration by default, CLI user creation, English & Ukrainian UI, light/dark themes, daily database backups, and `/status` + `/api/health`.

## Architecture

- **Application:** Next.js 16 (`output: "standalone"`), React 19, Tailwind CSS 4, `next-intl` (`en`, `uk`), Recharts 3.
- **Data & Auth:** Drizzle ORM + PostgreSQL 17 (`lib/server/db/*`), HTTP-only session cookies with SHA-256 token hashes and `bcryptjs` passwords (`lib/server/auth.ts`).
- **Migrations:** applied automatically on server boot via `instrumentation.ts` (and manually with `npm run db:migrate`).
- **No separate API server, Nginx, mkcert, or Prometheus/Grafana stack.**

## Synology NAS + Tailscale Setup

1. Copy `.env.example` to `.env` and set strong `POSTGRES_USER` and `POSTGRES_PASSWORD` values:

   ```bash
   cp .env.example .env
   ```

2. Build and start the stack (PostgreSQL, Next.js standalone app, and daily DB backups):

   ```bash
   make up
   ```

3. Expose the app privately over HTTPS inside your Tailnet using Tailscale Serve on the NAS:

   ```bash
   tailscale serve --bg 3000
   ```

   Tailscale automatically provisions a trusted Let's Encrypt certificate for `https://<nas-name>.<tailnet>.ts.net` so `Secure` session cookies work without opening any router ports.
   (If you test over plain HTTP on a private LAN/Tailscale IP, set `COOKIE_SECURE=false` and `APP_BIND_HOST=0.0.0.0` in `.env`.)

4. Create your 2 family accounts:
   - Either set `ALLOW_REGISTRATION=true` temporarily in `.env`, register both users at `/register`, and set `ALLOW_REGISTRATION=false` again;
   - Or create users directly from the CLI (on host with `DATABASE_URL` set):

     ```bash
     npm run user:create -- alice@example.com "Alice" "your-strong-password-12+"
     ```

5. Check health anytime:
   - Browser: `/status`
   - JSON / Uptime Kuma / curl: `GET /api/health`

## Local Development

```bash
cp .env.example .env
docker compose up -d db
npm install
npm run db:migrate
npm run dev
```

Open `http://localhost:3000` (set `COOKIE_SECURE=false` in `.env` for local plain HTTP if running a production build).

## Verification

```bash
npm run check:all   # typecheck, lint, Vitest unit tests, and self-checks
npm run build       # production standalone build
```

## Backups & Restore

Daily `pg_dump --format=custom` snapshots are written to `./backups` (7 daily + 4 weekly retained). Mount or include `./backups` in Synology Hyper Backup.

```bash
make backup
make restore BACKUP=backups/<snapshot> CONFIRM=--confirm
```

## Database Schema

Source of truth: [lib/server/db/schema.ts](lib/server/db/schema.ts).

```mermaid
erDiagram
    app_user ||--o{ session : "has"
    app_user ||--o{ account : "owns"
    app_user ||--o{ category : "owns"
    app_user ||--o{ transaction : "creates"
    account ||--o{ transaction : "contains"
    category o|--o{ transaction : "labels"

    app_user {
        uuid id PK
        text email UK
        text password_hash
        text display_name
        timestamptz password_changed_at
    }
    session {
        uuid id PK
        uuid user_id FK
        text token_hash UK
        timestamptz expires_at
        timestamptz revoked_at "nullable"
    }
    currency {
        text code PK
        text name
        text symbol
        smallint minor_unit
    }
    app_setting {
        smallint id PK
        text base_currency_code
        timestamptz updated_at
    }
    exchange_rate {
        text base_code PK
        text quote_code PK
        date rate_date
        text rate
        timestamptz fetched_at
    }
    account {
        uuid id PK
        uuid user_id FK
        text name
        text type
        text currency_code
        bigint opening_balance_minor
        boolean is_shared
        boolean include_in_balance
        boolean is_archived
    }
    category {
        uuid id PK
        uuid user_id FK
        text name UK
        text icon
        text color
        text[] types
    }
    transaction {
        uuid id PK
        uuid account_id FK
        uuid category_id FK "nullable"
        uuid created_by_id FK
        text type
        uuid transfer_group_id "nullable"
        bigint amount_minor
        date booked_on
        text import_hash "nullable, unique per account"
        text[] tags
    }
    import_template {
        uuid id PK
        text name UK
        text format
        jsonb config
        uuid created_by_id FK
    }
    categorization_rule {
        uuid id PK
        text pattern
        text match_field
        text transaction_type
        uuid category_id FK
        integer priority
        uuid created_by_id FK
    }
    category_budget {
        uuid id PK
        uuid category_id UK
        bigint monthly_limit_minor
        uuid created_by_id FK
    }
    recurring_transaction {
        uuid id PK
        uuid account_id FK
        uuid to_account_id FK "nullable"
        uuid category_id FK "nullable"
        text type
        bigint amount_minor
        text cadence
        date next_run_on
        boolean auto_post
        boolean is_active
    }
    api_token {
        uuid id PK
        uuid user_id FK
        text name
        text token_hash UK
        uuid default_account_id FK "nullable"
        timestamptz last_used_at
    }
```
