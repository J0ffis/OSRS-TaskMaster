// Reading a request's body and making replies.

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/**
 * The body as text, refusing (413) one of more than `limit` bytes. With a Content-Length, which is what the
 * plugin and browsers send, it is read in one go: joining the pieces costs processing time. Without one
 * (chunked) it is read piece by piece, to stop as soon as it passes the limit.
 */
export async function readBody(request, limit) {
  const len = Number(request.headers.get("Content-Length") ?? 0);
  if (len > limit) throw new HttpError(413, "Too large");
  if (!request.body) return "";
  if (request.headers.has("Content-Length")) {
    const whole = await request.arrayBuffer();
    if (whole.byteLength > limit) throw new HttpError(413, "Too large"); // whatever the header said
    return new TextDecoder().decode(whole);
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, "Too large");
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const part of chunks) { all.set(part, at); at += part.byteLength; }
  return new TextDecoder().decode(all);
}

export function json(data, status = 200, extra = {}) {
  return jsonText(JSON.stringify(data), status, extra);
}

/** A reply whose JSON text is already made. */
export function jsonText(text, status = 200, extra = {}) {
  return new Response(text, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", ...extra },
  });
}
