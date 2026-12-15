import { createBaileysTransport } from "@risinghq/whatsapp/baileys";
import { createGateway, type Gateway } from "@risinghq/whatsapp/gateway";
import type { Logger } from "@risinghq/whatsapp/logger";
import { openDatabase, type DatabaseSync } from "@risinghq/whatsapp/sqlite";
import { renderQrToTerminal } from "@risinghq/whatsapp/terminal-qr";
import { join } from "node:path";
import type { Config } from "../config";

export interface Container {
  readonly db: DatabaseSync;
  readonly gateway: Gateway;
}

export async function buildContainer(
  config: Config,
  log: Logger,
  onSessionEnded: () => void
): Promise<Container> {
  const db = openDatabase(join(config.DATA_DIR, "gateway.sqlite"));
  let pairing: string | null = null;

  const transport = await createBaileysTransport({
    authDir: join(config.DATA_DIR, "auth"),
    db,
    logger: log,
    onQr: (qr) => {
      pairing = qr;
      renderQrToTerminal(qr);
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
    onSessionEnded,
  });

  return { db, gateway };
}
