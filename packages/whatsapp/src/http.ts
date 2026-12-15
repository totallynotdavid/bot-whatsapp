import { createHash, timingSafeEqual } from "node:crypto";

export function sameText(a: string, b: string): boolean {
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(a), hash(b));
}

// Null when the body is larger than allowed. The check runs while reading,
// because anyone may reach an endpoint before it has checked who they are.
export async function readBody(
  request: Request,
  maxBytes: number
): Promise<Buffer | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
