import { afterEach, describe, expect, test } from "vitest";
import type { BaileysFactory } from "../src/bootstrap/container";
import { run, type RunningBot } from "../src/bootstrap/run";
import { FakeTransport, OWNER_PHONE } from "./fixtures";

function freePort(): number {
  const server = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = server.port!;
  void server.stop(true);
  return port;
}

function setup(env: Record<string, string> = {}) {
  const transport = new FakeTransport();
  let built = 0;
  const baileysFactory: BaileysFactory = async () => {
    built++;
    return transport;
  };
  const start = () =>
    run({
      env: {
        OWNER_PHONE,
        DB_PATH: ":memory:",
        PHOTOS_DIR: "/tmp/library-run-photos",
        LOG_LEVEL: "error",
        HTTP_PORT: String(freePort()),
        ...env,
      },
      baileysFactory,
      renderQr: () => {},
    });
  return { start, transport, builtCount: () => built };
}

describe("run", () => {
  let running: RunningBot | undefined;

  afterEach(async () => {
    await running?.container.notifyServer.stop();
    running?.container.db.close();
    running = undefined;
  });

  test("listens, connects the transport and tells the owner", async () => {
    const { start, transport, builtCount } = setup();

    running = await start();

    expect(builtCount()).toBe(1);
    expect(transport.events).toEqual(["onClose", "onMessage", "connect"]);
    expect(transport.texts).toEqual([
      { chatId: `${OWNER_PHONE}@s.whatsapp.net`, text: "[INICIO]" },
    ]);
  });

  test("stops before building anything when the configuration is invalid", async () => {
    const { start, transport, builtCount } = setup({ OWNER_PHONE: "abc" });

    await expect(start()).rejects.toThrow("OWNER_PHONE");

    expect(builtCount()).toBe(0);
    expect(transport.events).toEqual([]);
  });
});
