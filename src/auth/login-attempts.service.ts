import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60_000;

/**
 * Per-account brute-force protection (on top of the per-IP rate limit): after 10 wrong passwords for one
 * email within 15 minutes, sign-in for that email is refused for 15 minutes — even with the right password,
 * so the attacker learns nothing. In memory: fine for the single API instance; it resets on restart.
 */
@Injectable()
export class LoginAttemptsService {
  private readonly failures = new Map<string, number[]>();

  private recent(email: string, now = Date.now()) {
    const list = (this.failures.get(email) ?? []).filter((t) => now - t < WINDOW_MS);
    if (list.length) this.failures.set(email, list);
    else this.failures.delete(email);
    return list;
  }

  /** Throws 429 while the account is locked. */
  assertNotLocked(email: string) {
    if (this.recent(email).length >= MAX_FAILURES) {
      throw new HttpException('Too many failed sign-in attempts for this account. Try again in 15 minutes or ask an administrator to reset the password.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /** Records a failure; returns true when this failure locks the account. */
  recordFailure(email: string): boolean {
    const list = this.recent(email);
    list.push(Date.now());
    this.failures.set(email, list);
    return list.length === MAX_FAILURES;
  }

  clear(email: string) {
    this.failures.delete(email);
  }
}
