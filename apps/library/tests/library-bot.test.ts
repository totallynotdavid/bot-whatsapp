import { describe, expect, test } from "vitest";
import {
  GROUP_CHAT,
  LIBRARIAN_PHONE,
  OWNER_PHONE,
  makeMessage,
  makePhotoMessage,
  makeWorld,
  startLibrary,
  type World,
} from "./fixtures";

describe("library bot", () => {
  test("runs the command, logs its use and reacts with a check mark", async () => {
    const world = makeWorld();
    const library = await startLibrary(world);

    await library.deliver(makeMessage({ text: "!estado" }));

    expect(world.transport.texts).toEqual([
      { chatId: GROUP_CHAT.id, text: "La biblioteca está cerrada." },
    ]);
    expect(world.events.usages).toEqual([
      {
        commandId: "!estado",
        commandName: "estado",
        message: expect.objectContaining({ text: "!estado" }),
        phone: LIBRARIAN_PHONE,
        at: world.clock,
      },
    ]);
    expect(world.transport.emojis).toEqual([
      { messageId: "msg-1", emoji: "✅" },
    ]);
  });

  test("handles a command sent as a photo caption", async () => {
    const world = makeWorld();
    world.transport.attachMedia("msg-1", "jpeg-bytes");
    const library = await startLibrary(world);

    await library.deliver(makePhotoMessage("!abierto"));

    expect(world.attendance.records).toHaveLength(1);
    expect(world.transport.texts[0]?.text).toContain("se ha abierto");
  });

  test("records a sender the message gives no phone for by their contact", async () => {
    const world = makeWorld();
    world.transport.attachMedia("msg-1", "jpeg-bytes");
    Object.assign(world.transport, {
      contacts: { phoneOf: async () => "51977777777" },
    });
    const library = await startLibrary(world);

    await library.deliver({
      ...makePhotoMessage("!abierto"),
      sender: { id: "opaque-1" },
    });

    expect(world.attendance.records[0]?.managerNumber).toBe("51977777777");
    expect(world.events.usages[0]?.phone).toBe("51977777777");
  });

  test.each(["  !ESTADO por favor", "!estado\nhola"])(
    "reads %j as !estado",
    async (text) => {
      const world = makeWorld();
      const library = await startLibrary(world);

      await library.deliver(makeMessage({ text }));

      expect(world.transport.texts[0]?.text).toBe(
        "La biblioteca está cerrada."
      );
    }
  );

  test.each(["buenos días", "estado !", "!"])(
    "ignores %j, which is no command",
    async (text) => {
      const world = makeWorld();
      const library = await startLibrary(world);

      await library.deliver(makeMessage({ text }));

      expect(world.transport.texts).toEqual([]);
      expect(world.events.usages).toEqual([]);
      expect(world.events.failures).toEqual([]);
      expect(world.transport.emojis).toEqual([]);
    }
  );

  test("ignores commands sent in a private chat", async () => {
    const world = makeWorld();
    const library = await startLibrary(world);

    await library.deliver(
      makeMessage({
        text: "!estado",
        chat: world.transport.directChat(LIBRARIAN_PHONE),
      })
    );

    expect(world.transport.texts).toEqual([]);
    expect(world.events.usages).toEqual([]);
  });

  test("only reacts to the configured prefix", async () => {
    const world = makeWorld();
    const library = await startLibrary(world, "#");

    await library.deliver(makeMessage({ id: "a", text: "!estado" }));
    expect(world.transport.texts).toEqual([]);

    await library.deliver(makeMessage({ id: "b", text: "#estado" }));
    expect(world.transport.texts).toHaveLength(1);
    expect(world.events.usages[0]?.commandId).toBe("#estado");
  });

  test("logs an unknown command as an error, without replying or reacting", async () => {
    const world = makeWorld();
    const library = await startLibrary(world);

    await library.deliver(makeMessage({ text: "!traducir hola" }));

    expect(world.events.failures).toEqual([
      expect.objectContaining({
        phone: LIBRARIAN_PHONE,
        error: new Error("Unrecognized command: traducir"),
      }),
    ]);
    expect(world.transport.texts).toEqual([]);
    expect(world.transport.emojis).toEqual([]);
    expect(world.events.usages).toEqual([]);
  });

  test("answers everyone in the group alike: no command needs a rank", async () => {
    const world = makeWorld();
    const library = await startLibrary(world);

    for (const senderPhone of [OWNER_PHONE, "51955555555"]) {
      await library.deliver(
        makeMessage({ id: senderPhone, text: "!estado", senderPhone })
      );
    }

    expect(world.transport.texts).toHaveLength(2);
  });

  test("still replies and reacts when the event log is down", async () => {
    const world = makeWorld();
    world.events.failWrites = true;
    const library = await startLibrary(world);

    await library.deliver(makeMessage({ text: "!estado" }));

    expect(world.transport.texts).toHaveLength(1);
    expect(world.transport.emojis).toHaveLength(1);
    expect(world.logs).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "Could not record the command",
      })
    );
  });

  test("survives an unknown command while the event log is down", async () => {
    const world = makeWorld();
    world.events.failWrites = true;
    const library = await startLibrary(world);

    await library.deliver(makeMessage({ text: "!nada" }));

    expect(world.logs).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "Could not record the failure",
      })
    );
  });

  test.each([
    ["a photo is missing", () => {}, () => makeMessage({ text: "!abierto" })],
    [
      "the record cannot be written",
      (world: World) => {
        world.attendance.failRecords = true;
        world.transport.attachMedia("msg-1", "jpeg-bytes");
      },
      () => makePhotoMessage("!cerrado"),
    ],
    [
      "the photo cannot be downloaded",
      () => {},
      () => makePhotoMessage("!abierto"),
    ],
    [
      "the status cannot be read",
      (world: World) => {
        world.attendance.failReads = true;
      },
      () => makeMessage({ text: "!estado" }),
    ],
    [
      "the openings cannot be read",
      (world: World) => {
        world.attendance.failReads = true;
      },
      () => makeMessage({ text: "!revisar" }),
    ],
  ])("replies but does not react when %s", async (_name, arrange, message) => {
    const world = makeWorld();
    arrange(world);
    const library = await startLibrary(world);

    await library.deliver(message());

    expect(world.transport.texts).toHaveLength(1);
    expect(world.transport.emojis).toEqual([]);
    expect(world.events.usages).toHaveLength(1);
    expect(world.events.failures).toEqual([]);
  });

  test("reacts when a command answers despite a failed side lookup", async () => {
    const world = makeWorld();
    world.attendance.seed({
      action: "open",
      managerNumber: LIBRARIAN_PHONE,
      imageUrl: "https://files.example/a.jpg",
      timestamp: new Date(2025, 2, 10, 8),
    });
    world.attendance.failLibrarianLookups = true;
    const library = await startLibrary(world);

    await library.deliver(makeMessage({ text: "!estado" }));

    expect(world.transport.texts).toHaveLength(1);
    expect(world.transport.emojis).toHaveLength(1);
  });

  test("a reply the transport refuses is logged as a failure, without a check mark", async () => {
    const world = makeWorld();
    world.transport.attachMedia("msg-1", "jpeg-bytes");
    const library = await startLibrary(world);
    world.transport.failNextSend("permanent", "not a participant");

    await library.deliver(makePhotoMessage("!abierto"));

    expect(world.attendance.records).toHaveLength(1);
    expect(world.transport.texts).toEqual([]);
    expect(world.transport.emojis).toEqual([]);
    expect(world.events.failures).toEqual([
      expect.objectContaining({
        phone: LIBRARIAN_PHONE,
        error: new Error("Send permanent: not a participant"),
      }),
    ]);
  });
});
