import { z } from "zod";

const secret = z.string().min(32, "Needs at least 32 characters");

const schema = z.object({
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  // The account's session, keys and undelivered events. Losing it unlinks the
  // account and drops the events.
  DATA_DIR: z.string().min(1).default("./data"),

  // Only the client's private network may reach this address.
  HTTP_HOST: z.string().min(1).default("127.0.0.1"),
  HTTP_PORT: z.coerce.number().int().positive().max(65535).default(6100),

  GATEWAY_API_TOKEN: secret,
  GATEWAY_EVENT_SECRET: secret,
  GATEWAY_EVENTS_URL: z.url(),

  // Names this gateway to the client, which places channels on gateways by id.
  GATEWAY_ID: z.string().min(1),
  // 32 random bytes, base64: openssl rand -base64 32. Encrypts the copy of each
  // login kept at the client's origin. Whoever holds it can read the copies.
  AUTH_KEY: z.string().min(1),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(
  env: Record<string, string | undefined> = process.env
): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Configuration validation failed:\n${problems}`);
  }
  return result.data;
}
