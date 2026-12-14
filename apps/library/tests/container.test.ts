import { afterEach, describe, expect, test } from "vitest";
import {
  buildContainer,
  type BaileysFactory,
  type TransportOptions,
} from "../src/bootstrap/container";
import { loadConfig } from "../src/config";
import {
  FakeTransport,
  makeMessage,
  makePhotoMessage,
  OWNER_PHONE,
  recordingLogger,
} from "./fixtures";

const ENV = {
  OWNER_PHONE,
  DB_PATH: ":memory:",
  PHOTOS_DIR: "/tmp/library-container-photos",
};

function fakeFactory() {
  const calls: TransportOptions[] = [];
  const transport = new FakeTransport();
  const baileysFactory: BaileysFactory = async (options) => {
    calls.push(options);
    return transport;
  };
  return { baileysFactory, calls, transport };
}

function setup(env: Record<string, string> = {}) {
  const { log, entries } = recordingLogger();
  const rendered: string[] = [];
  const fakes = fakeFactory();
  const build = () =>
    buildContainer(loadConfig({ ...ENV, ...env }), log, {
      baileysFactory: fakes.baileysFactory,
      renderQr: (qr) => rendered.push(qr),
    });
  return { build, log, entries, rendered, ...fakes };
}

describe("buildContainer", () => {
  const dbs: Array<{ close(): void }> = [];

  afterEach(() => {
    for (const db of dbs.splice(0)) db.close();
  });

  test("builds the Baileys transport and wires SQLite", async () => {
    const { build, calls, transport, log } = setup();

    const container = await build();
    dbs.push(container.db);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.logger).toBe(log);
    expect(calls[0]?.db).toBe(container.db);
    expect(container.transport).toBe(transport);
    expect(container.ownerPhone).toBe(OWNER_PHONE);
  });

  test("hands the Baileys transport a QR handler that renders the code without logging it", async () => {
    const { build, calls, rendered, entries } = setup();
    const container = await build();
    dbs.push(container.db);

    calls[0]!.onQr("2@pairing-payload");

    expect(rendered).toEqual(["2@pairing-payload"]);
    expect(JSON.stringify(entries)).not.toContain("pairing-payload");
  });

  test("does not connect the transport", async () => {
    const { build, transport } = setup();

    const container = await build();
    dbs.push(container.db);

    expect(transport.events).toEqual([]);
  });

  test("retries a media download the transport drops", async () => {
    const { build, transport } = setup();
    const container = await build();
    dbs.push(container.db);
    transport.attachMedia("msg-1", "jpeg-bytes");
    transport.failNextDownloads(1);
    await container.bot.start(() => {});

    await transport.deliver(makePhotoMessage("!abierto"));
    await container.bot.idle();

    expect(transport.downloadAttempts).toBe(2);
    expect(transport.texts[0]?.text).toContain("se ha abierto");
  });

  test("builds a bot for the configured prefix", async () => {
    const { build, transport } = setup({ COMMAND_PREFIX: "#" });
    const container = await build();
    dbs.push(container.db);
    await container.bot.start(() => {});

    await transport.deliver(makeMessage({ id: "a", text: "!estado" }));
    await transport.deliver(makeMessage({ id: "b", text: "#estado" }));
    await container.bot.idle();

    expect(transport.texts).toHaveLength(1);
  });
});
