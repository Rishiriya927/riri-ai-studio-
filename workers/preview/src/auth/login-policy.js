// Pure login throttling policy. Callers MUST persist the returned state in a
// shared, atomic store (for example a Durable Object); process memory is not safe.
export const LOGIN_LIMITS = Object.freeze({
  windowMs: 15 * 60 * 1000,
  maxFailures: 5,
  lockoutMs: 15 * 60 * 1000
});

export function evaluateLoginAttempt(state, now = Date.now(), limits = LOGIN_LIMITS) {
  if (!Number.isFinite(now)) throw new TypeError("invalid_now");
  const windowMs = limits.windowMs;
  const maxFailures = limits.maxFailures;
  const lockoutMs = limits.lockoutMs;
  if (!Number.isInteger(windowMs) || windowMs < 1000 ||
      !Number.isInteger(maxFailures) || maxFailures < 1 || maxFailures > 20 ||
      !Number.isInteger(lockoutMs) || lockoutMs < 1000) {
    throw new TypeError("invalid_login_limits");
  }

  const failures = Number.isInteger(state?.failures) && state.failures >= 0 ? state.failures : 0;
  const windowStartedAt = Number.isFinite(state?.windowStartedAt) ? state.windowStartedAt : now;
  const lockedUntil = Number.isFinite(state?.lockedUntil) ? state.lockedUntil : 0;

  if (lockedUntil > now) {
    return { allowed: false, reason: "locked", retryAfterMs: lockedUntil - now, state: { failures, windowStartedAt, lockedUntil } };
  }
  if (lockedUntil > 0 && lockedUntil <= now) {
    return { allowed: true, reason: "allowed", retryAfterMs: 0, state: { failures: 0, windowStartedAt: now, lockedUntil: 0 } };
  }

  const activeWindow = now - windowStartedAt < windowMs && now >= windowStartedAt;
  const currentFailures = activeWindow ? failures : 0;
  const currentWindowStart = activeWindow ? windowStartedAt : now;

  return {
    allowed: true,
    reason: "allowed",
    retryAfterMs: 0,
    state: { failures: currentFailures, windowStartedAt: currentWindowStart, lockedUntil: 0 }
  };
}

export function recordLoginFailure(state, now = Date.now(), limits = LOGIN_LIMITS) {
  const gate = evaluateLoginAttempt(state, now, limits);
  if (!gate.allowed) return gate;
  const failures = gate.state.failures + 1;
  const locked = failures >= limits.maxFailures;
  const nextState = {
    failures,
    windowStartedAt: gate.state.windowStartedAt,
    lockedUntil: locked ? now + limits.lockoutMs : 0
  };
  return {
    allowed: !locked,
    reason: locked ? "locked" : "failure_recorded",
    retryAfterMs: locked ? limits.lockoutMs : 0,
    state: nextState
  };
}

export function recordLoginSuccess(state, now = Date.now()) {
  if (!Number.isFinite(now)) throw new TypeError("invalid_now");
  return { failures: 0, windowStartedAt: now, lockedUntil: 0 };
}
