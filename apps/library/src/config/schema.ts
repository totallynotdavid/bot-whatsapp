import { z } from "zod";

const variables = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("production"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  OWNER_PHONE: z
    .string()
    .regex(/^\d{10,15}$/, "Must be 10-15 digits without formatting"),
  COMMAND_PREFIX: z.string().min(1).max(3).default("!"),

  DB_PATH: z.string().min(1).default("./data/library.sqlite"),
  PHOTOS_DIR: z.string().min(1).default("./data/library-photos"),
  BAILEYS_AUTH_DIR: z.string().min(1).default(".baileys_auth"),

  HTTP_HOST: z.string().min(1).default("127.0.0.1"),
  HTTP_PORT: z.coerce.number().int().positive().max(65535).default(6000),
  NOTIFY_TOKEN: z.string().min(1).optional(),
  MCP_READ_TOKEN: z.string().min(1).optional(),
  MCP_SEND_TOKEN: z.string().min(1).optional(),
});

export const configSchema = variables.refine(
  (config) =>
    !config.MCP_READ_TOKEN || config.MCP_READ_TOKEN !== config.MCP_SEND_TOKEN,
  { path: ["MCP_SEND_TOKEN"], message: "Must differ from MCP_READ_TOKEN" }
);

export type Config = z.infer<typeof configSchema>;
