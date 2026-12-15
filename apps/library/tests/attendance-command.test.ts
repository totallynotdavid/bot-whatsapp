import type { Message } from "@risinghq/whatsapp/transport";
import { describe, expect, test } from "vitest";
import {
  GROUP_CHAT,
  LIBRARIAN_PHONE,
  makeAttachmentMessage,
  makeMessage,
  makePhotoMessage,
  makeWorld,
  startLibrary,
  type World,
} from "./fixtures";

async function send(world: World, message: Message): Promise<void> {
  const library = await startLibrary(world);
  await library.deliver(message);
}

describe.each([
  {
    action: "open",
    name: "abierto",
    confirmation: "¡La biblioteca se ha abierto! Gracias por tu colaboración.",
  },
  {
    action: "close",
    name: "cerrado",
    confirmation: "¡La biblioteca se ha cerrado! Gracias por tu colaboración.",
  },
] as const)("!$name", ({ action, name, confirmation }) => {
  test("stores the photo, records who did it and when, and confirms", async () => {
    const world = makeWorld();
    world.transport.attachMedia("msg-1", "jpeg-bytes");

    await send(world, makePhotoMessage(`!${name}`));

    expect(world.photos.uploads).toEqual([
      { managerNumber: LIBRARIAN_PHONE, content: "jpeg-bytes" },
    ]);
    expect(world.attendance.records).toEqual([
      {
        action,
        managerNumber: LIBRARIAN_PHONE,
        imageUrl: `https://files.example/${LIBRARIAN_PHONE}/1.jpg`,
        timestamp: world.clock,
      },
    ]);
    expect(world.transport.texts).toEqual([
      { chatId: GROUP_CHAT.id, text: confirmation },
    ]);
    expect(world.transport.emojis).toHaveLength(1);
  });

  test("asks for a photo when the message has none, and records nothing", async () => {
    const world = makeWorld();

    await send(world, makeMessage({ text: `!${name}` }));

    expect(world.transport.texts).toEqual([
      {
        chatId: GROUP_CHAT.id,
        text: "Por favor envía una foto de la biblioteca para confirmar tu ingreso/salida.",
      },
    ]);
    expect(world.transport.emojis).toEqual([]);
    expect(world.photos.uploads).toEqual([]);
    expect(world.attendance.records).toEqual([]);
  });

  test("asks for a photo when the attachment is a video", async () => {
    const world = makeWorld();

    await send(world, makeAttachmentMessage(`!${name}`, "video"));

    expect(world.transport.texts[0]?.text).toContain("envía una foto");
    expect(world.attendance.records).toEqual([]);
  });

  test("reports a problem and records nothing when the photo cannot be downloaded", async () => {
    const world = makeWorld();

    await send(world, makePhotoMessage(`!${name}`));

    expect(world.transport.texts).toEqual([
      { chatId: GROUP_CHAT.id, text: "Houston, tenemos un problema." },
    ]);
    expect(world.transport.emojis).toEqual([]);
    expect(world.attendance.records).toEqual([]);
    expect(world.logs).toContainEqual(
      expect.objectContaining({
        level: "error",
        message: "Could not register attendance",
      })
    );
  });

  test("reports a problem and records nothing when the upload fails", async () => {
    const world = makeWorld();
    world.transport.attachMedia("msg-1", "jpeg-bytes");
    world.photos.fail = true;

    await send(world, makePhotoMessage(`!${name}`));

    expect(world.transport.texts[0]?.text).toBe(
      "Houston, tenemos un problema."
    );
    expect(world.transport.emojis).toEqual([]);
    expect(world.attendance.records).toEqual([]);
  });
});
