export type ApprovalFingerprintJson =
  | null
  | boolean
  | number
  | string
  | ApprovalFingerprintJson[]
  | { [key: string]: ApprovalFingerprintJson };

export interface ApprovalFingerprintInput {
  actionKind: string;
  targetId: string;
  payload: ApprovalFingerprintJson;
  amountMinor?: number;
  currency?: string;
}

function canonicalJson(value: ApprovalFingerprintJson): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("fingerprint_numbers_must_be_finite");
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map(item => canonicalJson(item)).join(",") + "]";
  }
  if (typeof value !== "object") throw new TypeError("fingerprint_payload_must_be_json");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("fingerprint_payload_must_be_plain_json");
  }
  const record = value as Record<string, ApprovalFingerprintJson>;
  const keys = Object.keys(record).sort();
  for (const key of keys) {
    if (key === "__proto__" || key === "prototype" || key === "constructor") {
      throw new TypeError("fingerprint_payload_contains_unsafe_key");
    }
  }
  return "{" + keys.map(key => JSON.stringify(key) + ":" + canonicalJson(record[key])).join(",") + "}";
}

/**
 * Produce a deterministic, versioned digest for the exact server-derived execution
 * intent. The caller must construct payload from validated server-side data; never
 * accept a client-provided digest as proof of approval.
 */
export async function createApprovalRequestFingerprint(
  input: ApprovalFingerprintInput
): Promise<string> {
  if (
    typeof input.actionKind !== "string" || !input.actionKind.trim() || input.actionKind.length > 128 ||
    typeof input.targetId !== "string" || !input.targetId.trim() || input.targetId.length > 256 ||
    ((input.amountMinor === undefined) !== (input.currency === undefined)) ||
    (input.amountMinor !== undefined && (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 0)) ||
    (input.currency !== undefined && !/^[A-Z]{3}$/.test(input.currency))
  ) throw new TypeError("invalid_approval_fingerprint_input");

  const canonical = canonicalJson({
    version: "riri-approval-execution-v1",
    actionKind: input.actionKind,
    targetId: input.targetId,
    payload: input.payload,
    amountMinor: input.amountMinor ?? null,
    currency: input.currency ?? null
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  return "sha256:v1:" + hex;
}
