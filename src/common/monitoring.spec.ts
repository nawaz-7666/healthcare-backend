import type { ErrorEvent } from '@sentry/node';
import { scrubEvent, scrubText } from './monitoring.js';

describe('monitoring scrubbing', () => {
  it('masks phones and emails and keeps only the first line', () => {
    expect(scrubText('Invalid `prisma.patient.create()` invocation:\n{ phone: "9000010001", email: "a@b.com" }')).toBe('Invalid `prisma.patient.create()` invocation:');
    expect(scrubText('Failed for 9876543210 and rahul.patil@example.com')).toBe('Failed for [phone] and [email]');
    expect(scrubText('call +91 98765 43210 now')).toBe('call [phone] now');
    expect(scrubText('+919876543210 failed')).toBe('[phone] failed');
    expect(scrubText('order 12345678901234 total 1500')).toBe('order 12345678901234 total 1500'); // long ids are left alone
  });

  it('drops request data, extra data and breadcrumbs, and keeps only the user id', () => {
    const event = {
      type: undefined,
      request: { url: 'https://x/api/patients?q=rahul', data: '{"firstName":"Rahul"}', headers: { authorization: 'Bearer x' } },
      extra: { body: 'secret' },
      breadcrumbs: [{ message: 'GET /api/patients/123' }],
      user: { id: 'u1', email: 'admin@vithara.test', ip_address: '1.2.3.4' },
      exception: { values: [{ type: 'Error', value: 'boom 9000010001\nmore details' }] },
    } as unknown as ErrorEvent;
    const scrubbed = scrubEvent(event);
    expect(scrubbed.request).toBeUndefined();
    expect(scrubbed.extra).toBeUndefined();
    expect(scrubbed.breadcrumbs).toBeUndefined();
    expect(scrubbed.user).toEqual({ id: 'u1' });
    expect(scrubbed.exception?.values?.[0].value).toBe('boom [phone]');
  });
});
