// JSON that keeps the two values the contract carries and plain JSON loses:
// file bytes and message times. Used wherever a ref or content is stored or
// sent to another process.

export function encodeJson(value: unknown): string {
  return JSON.stringify(value, function (this: object, key, written: unknown) {
    // `written` has already been through toJSON, so the original is read.
    const raw = (this as Record<string, unknown>)[key];
    if (raw instanceof Uint8Array) {
      return { $bytes: Buffer.from(raw).toString("base64") };
    }
    return raw instanceof Date ? { $date: raw.getTime() } : written;
  });
}

export function decodeJson<T>(json: string): T {
  return JSON.parse(json, (_key, value: unknown) => {
    const tagged = value as { $bytes?: unknown; $date?: unknown } | null;
    if (typeof tagged?.$bytes === "string") {
      return Buffer.from(tagged.$bytes, "base64");
    }
    return typeof tagged?.$date === "number" ? new Date(tagged.$date) : value;
  }) as T;
}
