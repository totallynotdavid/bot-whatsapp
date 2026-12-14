import { setupGracefulShutdown } from "../../src/bootstrap/lifecycle";
import { run } from "../../src/bootstrap/run";
import { FakeTransport, OWNER_PHONE } from "../fixtures";

const probe = Bun.serve({ port: 0, fetch: () => new Response() });
const port = probe.port!;
void probe.stop(true);

const transport = new FakeTransport();
const { shutdown } = await run({
  env: {
    OWNER_PHONE,
    DB_PATH: ":memory:",
    PHOTOS_DIR: "/tmp/library-close-session-photos",
    LOG_LEVEL: "error",
    HTTP_PORT: String(port),
  },
  baileysFactory: async () => transport,
  renderQr: () => {},
});
setupGracefulShutdown(shutdown);
transport.events.length = 0;
process.on("exit", () => {
  console.log(`events:${transport.events.join(",")}`);
});

for (const trigger of process.argv.slice(2)) {
  if (trigger === "close") transport.endSession(new Error("logged out"));
  else process.emit("SIGTERM");
}

setTimeout(() => {
  console.log("did not exit");
  process.exit(0);
}, 5000);
