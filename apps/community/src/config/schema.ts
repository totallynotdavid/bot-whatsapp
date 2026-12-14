import { z } from "zod";

export const configSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("production"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  OWNER_PHONE: z
    .string()
    .regex(/^\d{10,15}$/, "Must be 10-15 digits without formatting"),
  COMMAND_PREFIX: z.string().min(1).max(3).default("/"),

  DB_PATH: z.string().min(1).default("./data/community.sqlite"),
  BAILEYS_AUTH_DIR: z.string().min(1).default(".baileys_auth"),
  MAX_CONCURRENT_JOBS: z.coerce.number().int().min(1).max(32).default(4),

  TTS_API_URL: z.url("Invalid TTS API URL").optional(),
  TTS_API_KEY: z.string().min(1).optional(),
  TTS_MODEL: z.string().min(1).default("gpt-4o-mini-tts"),
  TTS_VOICE: z.string().min(1).default("alloy"),

  // With a key, direct messages in plain language run commands.
  ROUTER_API_KEY: z.string().min(1).optional(),
  ROUTER_API_URL: z.url("Invalid router API URL").optional(),
  ROUTER_MODEL: z.string().min(1).default("claude-haiku-5-5"),
});

export type Config = z.infer<typeof configSchema>;
