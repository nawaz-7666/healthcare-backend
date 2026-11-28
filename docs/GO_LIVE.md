# Vithara HealthCare — Go-live runbook

For the hospital administrator / IT owner. Keep this up to date when anything about hosting changes.

## 1. One-time setup (accounts and settings)

| Where | Setting | Purpose |
|---|---|---|
| Render → service → Environment | `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` (12+ chars) | Creates the first admin on the empty database. **Delete `BOOTSTRAP_ADMIN_PASSWORD` after the first sign-in.** |
| Render → Environment | `SENTRY_DSN` | Error monitoring (optional but recommended). Patient data is scrubbed before sending. |
| Render → Environment | `RESEND_API_KEY`, `MAIL_FROM`, `CRON_SECRET` (32+ random chars) | Appointment confirmation and reminder emails. |
| Render → Settings → Build & Deploy (done) | Connected to GitHub `healthcare-backend`, Auto-Deploy on commit | Every push to `main` builds, applies database migrations and deploys the API. |
| Cloudflare (done) | Live at https://vithara-healthcare.vithara-healthcare-frontend.workers.dev, connected to GitHub `healthcare-frontend` (Workers Builds) | Every push to `main` builds and deploys the staff app and the public `/book` page. Its address must be in Render `CORS_ORIGINS` (already set). |
| GitHub `healthcare-backend` → Settings → Secrets → Actions | `API_URL`, `CRON_SECRET` | Daily 18:00 IST reminder job. |
| same | `BACKUP_DATABASE_URL` (Neon **production**, *direct* connection string), `BACKUP_PASSPHRASE` (40+ random chars) | Nightly encrypted backup with an automatic restore check. **Keep a copy of the passphrase offline** (printed, in a safe): without it no backup can be opened. |

Generate random secrets with: `node -e "console.log(require('crypto').randomBytes(36).toString('base64url'))"`

## 2. Go-live checklist

- [ ] First admin created, `BOOTSTRAP_ADMIN_PASSWORD` removed from Render.
- [ ] Hospital settings → **Hospital details** filled (name, address, phone, GSTIN if registered).
- [ ] Hospital settings → **Rooms & beds** entered with real daily and nursing charges.
- [ ] **Doctors** added with fees and weekly schedules; doctor logins created (Staff & access) and linked.
- [ ] **Laboratory → Tests & prices** and **Billing → Services & prices** entered.
- [ ] **Pharmacy**: medicines with prices and GST; opening stock received with real batch numbers and expiry dates.
- [ ] Staff accounts created with the right roles; everyone has changed their temporary password.
- [ ] One full rehearsal on production with a test patient (book → check-in → consult → lab → bill → pay → print), then cancel/refund the test records.
- [ ] Backup workflow run once by hand (Actions → Database backup → Run workflow) and shows **Restore drill passed**.
- [ ] Sentry receives a test error (optional).
- [ ] Repositories made **private** (strongly recommended for a live hospital — see §6).
- [ ] Render paid plan considered: the free plan sleeps after 15 minutes idle (first request then takes ~50 s).

## 3. Backups and restore

**What exists**
- *Neon point-in-time restore*: Neon keeps history for the last **6 hours** on the free plan. Use it for "undo the last few hours".
- *Nightly encrypted dump* (GitHub Actions, 02:00 IST, kept 30 days). Each run restores the dump into a scratch database and
  compares row counts, so a backup is only kept if it actually restores.

**Restoring a nightly backup** (do this into a NEW Neon branch first — never straight over production):
1. GitHub → `healthcare-backend` → Actions → *Database backup* → pick the run → download the artifact.
2. Check integrity: `sha256sum -c vithara_<date>.sha256`
3. Decrypt: `gpg --decrypt --output vithara.dump vithara_<date>.dump.gpg` (asks for `BACKUP_PASSPHRASE`).
4. In Neon, create an empty branch (or project) and copy its direct connection string as `$TARGET`.
5. `pg_restore --no-owner --no-privileges --dbname="$TARGET" vithara.dump`
6. Check the data (patients, bills, latest appointments). If it is right, point Render's `DATABASE_URL` / `DIRECT_DATABASE_URL`
   at the restored branch (or make it the default branch in Neon) and redeploy.
7. Delete the decrypted `vithara.dump` file securely afterwards.

Practise this restore once a quarter and note the date here: _not yet done_.

## 4. Security features in place

- Staff-only login; scrypt password hashing; 5 sign-in attempts per minute per IP **and** a 15-minute lock after 10 wrong
  passwords for one account; temporary passwords must be changed first.
- Sessions end immediately on password change, admin reset, deactivation, role change or "Sign out everywhere".
- Role-based permissions on every API route (deny by default); clinical records only by doctors and nurses.
- Append-only audit log (database trigger blocks edits/deletes) of every read and change of patient data, every export,
  sign-ins and failed sign-ins.
- HTTPS everywhere, strict security headers and Content-Security-Policy on the web app, `no-store` on all API responses,
  sessionStorage tokens (cleared when the tab closes).
- CSV exports protected against spreadsheet formula injection; database stock/booking/bed rules enforced in the database.
- Error monitoring never sends request bodies, headers, names, emails or phone numbers.

## 5. If something goes wrong (incident response)

1. **Contain**: deactivate affected staff accounts (Staff & access), use "Sign out everywhere", rotate secrets on Render
   (`JWT_SECRET` change signs everyone out), and reset the Neon database password if it may have leaked.
2. **Investigate** with the audit log (`audit_logs` table: who read/changed which patient, from which IP).
3. **Report** — Indian law has short deadlines:
   - **CERT-In**: report cyber security incidents within **6 hours** of noticing them (incident@cert-in.org.in).
   - **DPDP Act 2023**: inform the **Data Protection Board** and **each affected person** of a personal data breach without
     delay, as the DPDP Rules require.
   Ask your legal adviser to confirm the current requirements; keep notes of what happened and when.
4. **Recover** from backup if data was damaged (§3), then fix the cause before reopening access.

## 6. Known limits and recommendations

- The GitHub repositories are **public**. No secrets or patient data are in them, but making them private removes any risk
  of exposing how the system is built and keeps backup artifacts invisible to the public (they are encrypted either way).
- Free tiers have no uptime guarantee. For a live hospital, budget roughly ₹600–₹1,800/month for Render Starter and
  Neon Launch (always-on server, longer point-in-time restore).
- Sessions last 8 hours (one shift); staff sign in again after that.
- Patient self-service (cancel/reschedule online) and SMS/WhatsApp reminders are not built yet.
