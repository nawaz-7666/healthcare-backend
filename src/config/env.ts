import 'dotenv/config';
import { z } from 'zod';

/**
 * Environment variables, validated once at startup.
 * The app refuses to start with a missing or invalid value.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().startsWith('postgres', 'DATABASE_URL must be a Postgres connection string'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_TTL: z
    .string()
    .regex(/^\d+(ms|s|m|h|d|w)$/, 'JWT_TTL must look like 15m, 8h or 1d')
    .default('8h')
    .transform((value) => value as `${number}${'ms' | 's' | 'm' | 'h' | 'd' | 'w'}`),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),
  /** Email via Resend (https://resend.com). Without a key, emails are skipped and logged. */
  RESEND_API_KEY: z.string().min(10).optional(),
  /** Sender, e.g. "Vithara HealthCare <appointments@your-domain.in>" (domain verified in Resend). */
  MAIL_FROM: z.string().min(3).optional(),
  /** Error monitoring (https://sentry.io). Off when empty. Patient data is scrubbed before sending. */
  SENTRY_DSN: z.url().optional(),
  /** Shared secret for scheduled jobs (GitHub Actions sends it in the X-Job-Token header). */
  CRON_SECRET: z.string().min(32, 'CRON_SECRET must be at least 32 characters').optional(),
  /** One-time creation of the first admin when the users table is empty. Remove both after first login. */
  BOOTSTRAP_ADMIN_EMAIL: z.email().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().min(12, 'BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters').optional(),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error(`Invalid environment configuration:\n${z.prettifyError(parsed.error)}`);
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;
