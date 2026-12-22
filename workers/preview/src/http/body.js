// Read JSON from a Worker Request without buffering an unbounded body.
export async function readBoundedJsonRequest(request, maxBytes) {
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new TypeError("invalid_body_limit");
  const contentType = request.headers.get("Content-Type") ?? "";
  if (!/^\\s*application\\/json\\s*(?:;|$)/i.test(contentType)) return null;

  const declaredLength = request.headers.get("Content-Length");
  if (declaredLength && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > maxBytes)) return null;
  if (!request.body) return null;

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("request_body_too_large");
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
