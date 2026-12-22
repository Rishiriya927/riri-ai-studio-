import { evaluateLoginAttempt, recordLoginFailure, recordLoginSuccess } from "./login-policy.js";

const KEY_PATTERN = /^[A-Za-z0-9:_-]{8,128}$/;

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

// Durable Object is the shared, per-key serialization point for login throttling.
// Its ID must be derived from a server-side keyed hash of the owner identifier;
// never pass raw email addresses or usernames as the object name.
export class OwnerLoginRateLimiter {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    if (request.method !== "POST") return response({ ok: false, error: "method_not_allowed" }, 405);
    let body;
    try {
      body = await request.json();
    } catch {
      return response({ ok: false, error: "invalid_request" }, 400);
    }
    if (!body || !KEY_PATTERN.test(body.key ?? "") || !["check", "failure", "success"].includes(body.action)) {
      return response({ ok: false, error: "invalid_request" }, 400);
    }

    const now = Number.isFinite(body.now) ? body.now : Date.now();
    const result = await this.state.storage.transaction(async txn => {
      const storageKey = `login:${body.key}`;
      const current = await txn.get(storageKey) ?? { failures: 0, windowStartedAt: now, lockedUntil: 0 };
      if (body.action === "check") {
        const gate = evaluateLoginAttempt(current, now);
        if (gate.state !== current) await txn.put(storageKey, gate.state);
        return gate;
      }
      if (body.action === "failure") {
        const next = recordLoginFailure(current, now);
        await txn.put(storageKey, next.state);
        return next;
      }
      const cleared = recordLoginSuccess(current, now);
      await txn.put(storageKey, cleared);
      return { allowed: true, reason: "reset", retryAfterMs: 0, state: cleared };
    });

    return response({
      ok: true,
      allowed: result.allowed,
      reason: result.reason,
      retryAfterMs: result.retryAfterMs
    });
  }
}
