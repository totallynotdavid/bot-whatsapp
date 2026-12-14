import { FakeTransport } from "@bot-whatsapp/transport/fake";
import {
  createShutdown,
  setupGracefulShutdown,
  start,
} from "../../src/bootstrap/lifecycle";
import type { Container } from "../../src/bootstrap/container";
import { loadTestConfig } from "../fixtures";

loadTestConfig();

const step = (name: string) => async () => {
  console.log(`step:${name}`);
};

const transport = new FakeTransport();
const container = {
  db: {
    close: () => {
      console.log("step:database");
    },
  },
  jobQueue: { stop: step("queue") },
  messageProcessor: {},
  commandPrefix: "/",
  transport: Object.assign(transport, {
    stopReceiving: step("receiver"),
    stop: step("transport"),
  }),
} as unknown as Container;

const shutdown = createShutdown(container);
await start(container, shutdown);
setupGracefulShutdown(shutdown);

for (const trigger of process.argv.slice(2)) {
  if (trigger === "close") void transport.endSession("logged out");
  else process.emit("SIGTERM");
}

setTimeout(() => process.exit(0), 5000);
