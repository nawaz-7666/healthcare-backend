# Vithara HealthCare — Backend API

Hospital management API: patients, appointments, doctors, admissions, lab and billing.

**Stack:** NestJS 12 (ESM) · Prisma 7 · PostgreSQL (Neon) · Zod · JWT auth with role-based access

## Getting started

Requirements: Node.js 24+, a Postgres database (we use a Neon `dev` branch).

```bash
npm install                 # also generates the Prisma client
cp .env.example .env        # then fill in the values
npm run db:migrate          # apply migrations to your dev database
npm run db:seed             # load FAKE demo data (refuses to run in production)
npm run start:dev           # http://localhost:3000/api
```

Demo staff logins created by the seed (password = `SEED_DEFAULT_PASSWORD` from your `.env`):
`admin@`, `reception@`, `nurse@`, `lab@`, `accounts@`, `dr.sameer@`, `dr.ananya@`, `dr.rohan@`, `dr.kavita@`, `dr.priya@` — all `@vithara.test`.

## Scripts

| Script | What it does |
|---|---|
| `npm run start:dev` | Run with auto-reload |
| `npm run build` / `npm run start:prod` | Production build / run |
| `npm test` / `npm run test:e2e` | Unit / end-to-end tests (no database needed) |
| `npm run lint` / `npm run typecheck` | Static checks |
| `npm run db:migrate` | Create + apply a migration in development |
| `npm run db:deploy` | Apply pending migrations (production) |
| `npm run db:seed` | Load demo data (dev only) |
| `npm run db:reset` | Drop everything, re-migrate, re-seed (dev only!) |
| `npm run db:studio` | Browse the database |

## API (so far)

All routes are under `/api`. Every route requires a staff token unless marked public.

| Method | Path | Access |
|---|---|---|
| GET | `/health` | Public — liveness |
| GET | `/ready` | Public — checks the database |
| POST | `/auth/login` | Public — `{ email, password }` → `{ accessToken, expiresIn, user }` (5 tries/min/IP) |
| GET | `/auth/me` | Any signed-in staff |
| GET | `/users` | Admin |

## Optional features (environment variables)

| Variable | Enables |
|---|---|
| `RESEND_API_KEY`, `MAIL_FROM` | Booking confirmation and appointment reminder emails via [Resend](https://resend.com). Verify your sending domain in Resend first. Without them, emails are skipped and logged. |
| `CRON_SECRET` (≥ 32 chars) | The `POST /api/jobs/appointment-reminders` job endpoint. |

**Daily reminders:** `.github/workflows/appointment-reminders.yml` runs every day at 18:00 IST. Add two repository
secrets in GitHub (Settings → Secrets and variables → Actions): `API_URL` (e.g. `https://<service>.onrender.com/api`)
and `CRON_SECRET` (same value as on Render). Until both exist, the workflow skips itself.

## Modules

Patients · Doctors & schedules · Appointments & public booking · Admissions & beds · Laboratory · Billing (OPD/IPD, GST,
payments, refunds) · Pharmacy (batches, FEFO dispensing, expiry/low-stock alerts) · Prescriptions (allergy check) ·
Reports & CSV exports · Staff & roles · Hospital settings · Audit log.

## Security & compliance notes

- Passwords hashed with scrypt; login timing does not reveal which emails exist.
- Roles are read from the database on every request, so deactivating a user takes effect immediately.
- `audit_logs` is append-only (a database trigger blocks UPDATE/DELETE/TRUNCATE). Every read or write of patient data must be audited.
- Money is stored as integer paise. Bill/order prices are snapshots.
- Secrets live only in `.env` (git-ignored) or the hosting provider's environment settings. **This repository is public — never commit secrets or real patient data.**
