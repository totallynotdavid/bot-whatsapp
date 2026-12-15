import { createBaileysTransport } from "@risinghq/whatsapp/baileys";
import {
  createGateway,
  createGatewayHost,
  type GatewayHost,
} from "@risinghq/whatsapp/gateway";
import type { Logger } from "@risinghq/whatsapp/logger";
import { openDatabase } from "@risinghq/whatsapp/sqlite";
import { mkdirSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Config } from "../config";

// Each session keeps its keys, its spool and its send record in one folder, so
// removing the folder forgets the session whole.
export function buildHost(config: Config, log: Logger): GatewayHost {
  const root = join(config.DATA_DIR, "sessions");
  mkdirSync(root, { recursive: true });
  const folder = (channel: string) => join(root, channel);

  return createGatewayHost({
    apiToken: config.GATEWAY_API_TOKEN,
    logger: log,
    known: () =>
      readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name),
    forget: (channel) => rm(folder(channel), { recursive: true, force: true }),
    open: async (channel) => {
      mkdirSync(folder(channel), { recursive: true });
      const db = openDatabase(join(folder(channel), "gateway.sqlite"));
      let pairing: string | null = null;
      const transport = createBaileysTransport({
        channel,
        authDir: join(folder(channel), "auth"),
        db,
        logger: log,
        onQr: (qr) => {
          pairing = qr;
        },
      });
      const gateway = createGateway({
        transport,
        db,
        logger: log,
        apiToken: config.GATEWAY_API_TOKEN,
        eventSecret: config.GATEWAY_EVENT_SECRET,
        eventsUrl: config.GATEWAY_EVENTS_URL,
        qr: () => pairing,
      });
      return {
        ...gateway,
        async stop() {
          await gateway.stop();
          db.close();
        },
      };
    },
  });
}
