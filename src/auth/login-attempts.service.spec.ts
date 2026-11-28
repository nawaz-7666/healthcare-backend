import { LoginAttemptsService } from './login-attempts.service.js';

describe('LoginAttemptsService', () => {
  afterEach(() => vi.useRealTimers());

  it('locks an account after 10 failures and unlocks after 15 minutes', () => {
    vi.useFakeTimers();
    const s = new LoginAttemptsService();
    for (let i = 1; i < 10; i++) expect(s.recordFailure('a@x.test')).toBe(false);
    expect(() => s.assertNotLocked('a@x.test')).not.toThrow();
    expect(s.recordFailure('a@x.test')).toBe(true);
    expect(() => s.assertNotLocked('a@x.test')).toThrow(/Too many failed sign-in attempts/);
    expect(() => s.assertNotLocked('b@x.test')).not.toThrow(); // other accounts unaffected
    vi.advanceTimersByTime(15 * 60_000 + 1);
    expect(() => s.assertNotLocked('a@x.test')).not.toThrow();
  });

  it('a successful sign-in clears the count', () => {
    const s = new LoginAttemptsService();
    for (let i = 0; i < 9; i++) s.recordFailure('a@x.test');
    s.clear('a@x.test');
    expect(s.recordFailure('a@x.test')).toBe(false);
  });
});
