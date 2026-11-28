import * as Sentry from '@sentry/node';
import { env } from '../config/env.js';

/**
 * Error monitoring with Sentry, built so that no patient data leaves the server:
 * - only unexpected server errors (5xx) are reported, never 4xx responses;
 * - no default integrations, so request bodies, headers, cookies and query strings are never collected;
 * - messages are cut to their first line and phone numbers / emails are masked (database errors can echo values);
 * - the only user detail sent is the internal staff id (a UUID).
 * Off unless SENTRY_DSN is set.
 */

/** Indian mobile numbers, also written "98765 43210" or "+91-98765-43210". */
const PHONE = /(?<!\d)(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;

export function scrubText(text: string | undefined): string | undefined {
  if (!text) return text;
  return text.split('\n')[0].slice(0, 300).replace(EMAIL, '[email]').replace(PHONE, '[phone]');
}

export function scrubEvent<E extends Sentry.ErrorEvent>(event: E): E {
  delete event.request;
  delete event.extra;
  delete event.breadcrumbs;
  delete event.server_name;
  event.user = event.user?.id ? { id: event.user.id } : undefined;
  event.message = scrubText(event.message);
  for (const ex of event.exception?.values ?? []) ex.value = scrubText(ex.value);
  return event;
}

export const monitoringEnabled = !!env.SENTRY_DSN;

export function initMonitoring() {
  if (!monitoringEnabled) return;
  Sentry.initWithoutDefaultIntegrations({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    release: process.env.RENDER_GIT_COMMIT,
    // Collect nothing about requests or users beyond what we attach ourselves (belt and braces with beforeSend).
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, databaseQueryData: false },
    integrations: [Sentry.dedupeIntegration(), Sentry.linkedErrorsIntegration(), Sentry.onUncaughtExceptionIntegration(), Sentry.onUnhandledRejectionIntegration()],
    tracesSampleRate: 0,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: () => null,
  });
}

export function reportError(error: unknown, context: { userId?: string; route?: string }) {
  if (!monitoringEnabled) return;
  Sentry.captureException(error, {
    user: context.userId ? { id: context.userId } : undefined,
    tags: context.route ? { route: context.route } : undefined,
  });
}
