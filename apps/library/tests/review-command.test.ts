import { existsSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  GROUP_CHAT,
  LIBRARIAN_PHONE,
  makeMessage,
  makeWorld,
  startLibrary,
  type World,
} from "./fixtures";

function seedOpening(
  world: World,
  at: Date,
  url: string,
  phone = LIBRARIAN_PHONE
) {
  world.attendance.seed({
    action: "open",
    managerNumber: phone,
    imageUrl: url,
    timestamp: at,
  });
}

async function run(world: World): Promise<void> {
  const library = await startLibrary(world);
  await library.deliver(makeMessage({ text: "!revisar" }));
}

describe("!revisar", () => {
  test("sends each of today's opening photos, in order, captioned with who and when", async () => {
    const world = makeWorld();
    world.attendance.librarians.set(LIBRARIAN_PHONE, "Ana Pérez");
    world.attendance.librarians.set("51922222222", "Luis Gómez");
    world.images.contents.set("https://files.example/a.jpg", "photo-a");
    world.images.contents.set("https://files.example/b.jpg", "photo-b");
    seedOpening(
      world,
      new Date(2025, 2, 10, 15, 30),
      "https://files.example/b.jpg",
      "51922222222"
    );
    seedOpening(
      world,
      new Date(2025, 2, 10, 8, 5),
      "https://files.example/a.jpg"
    );

    await run(world);

    expect(world.transport.images).toEqual([
      {
        chatId: GROUP_CHAT.id,
        caption: "Ana Pérez: 8:05 AM",
        content: "photo-a",
      },
      {
        chatId: GROUP_CHAT.id,
        caption: "Luis Gómez: 3:30 PM",
        content: "photo-b",
      },
    ]);
    expect(world.transport.texts).toEqual([]);
  });

  // The file a photo is read from is the stored one, not a temporary copy.
  test("keeps the stored photo after sending it", async () => {
    const world = makeWorld();
    world.images.contents.set("https://files.example/a.jpg", "photo-a");
    seedOpening(world, new Date(2025, 2, 10, 8), "https://files.example/a.jpg");

    await run(world);

    expect(world.images.files).toHaveLength(1);
    expect(existsSync(world.images.files[0]!)).toBe(true);
  });

  test("leaves out openings from other days and closings", async () => {
    const world = makeWorld();
    world.images.contents.set("https://files.example/today.jpg", "today");
    world.images.contents.set("https://files.example/old.jpg", "old");
    seedOpening(
      world,
      new Date(2025, 2, 9, 23, 59),
      "https://files.example/old.jpg"
    );
    seedOpening(
      world,
      new Date(2025, 2, 11, 0, 0),
      "https://files.example/old.jpg"
    );
    seedOpening(
      world,
      new Date(2025, 2, 10, 0, 0),
      "https://files.example/today.jpg"
    );
    world.attendance.seed({
      action: "close",
      managerNumber: LIBRARIAN_PHONE,
      imageUrl: "https://files.example/old.jpg",
      timestamp: new Date(2025, 2, 10, 18),
    });

    await run(world);

    expect(world.transport.images.map((sent) => sent.content)).toEqual([
      "today",
    ]);
  });

  test("says nobody opened the library when there are no openings today", async () => {
    const world = makeWorld();

    await run(world);

    expect(world.transport.texts).toEqual([
      { chatId: GROUP_CHAT.id, text: "Hoy nadie abrió la biblioteca." },
    ]);
    expect(world.transport.images).toEqual([]);
    expect(world.transport.emojis).toHaveLength(1);
  });

  test("captions with the number when the opener is not a known librarian", async () => {
    const world = makeWorld();
    world.images.contents.set("https://files.example/a.jpg", "photo-a");
    seedOpening(
      world,
      new Date(2025, 2, 10, 8, 5),
      "https://files.example/a.jpg"
    );

    await run(world);

    expect(world.transport.images[0]?.caption).toBe(
      `${LIBRARIAN_PHONE}: 8:05 AM`
    );
  });

  test("replies with an error when the read fails", async () => {
    const world = makeWorld();
    world.attendance.failReads = true;

    await run(world);

    expect(world.transport.texts).toEqual([
      { chatId: GROUP_CHAT.id, text: "Hubo un error al obtener las imágenes." },
    ]);
    expect(world.transport.emojis).toEqual([]);
  });

  test("sends the other photos and names the one that cannot be read", async () => {
    const world = makeWorld();
    world.attendance.librarians.set(LIBRARIAN_PHONE, "Ana Pérez");
    world.images.contents.set("https://files.example/a.jpg", "photo-a");
    world.images.contents.set("https://files.example/c.jpg", "photo-c");
    seedOpening(world, new Date(2025, 2, 10, 8), "https://files.example/a.jpg");
    seedOpening(
      world,
      new Date(2025, 2, 10, 9, 30),
      "https://files.example/missing.jpg"
    );
    seedOpening(
      world,
      new Date(2025, 2, 10, 11),
      "https://files.example/c.jpg"
    );

    await run(world);

    expect(world.transport.images.map((sent) => sent.content)).toEqual([
      "photo-a",
      "photo-c",
    ]);
    expect(world.transport.texts).toEqual([
      {
        chatId: GROUP_CHAT.id,
        text: "No se pudieron enviar estas fotos:\n- Ana Pérez: 9:30 AM",
      },
    ]);
    expect(world.transport.emojis).toEqual([]);
    expect(world.logs).toContainEqual({
      level: "error",
      message: "Could not read an opening photo",
      metadata: {
        imageUrl: "https://files.example/missing.jpg",
        error: "no image at https://files.example/missing.jpg",
      },
    });
  });

  test("keeps going and names a photo that cannot be sent", async () => {
    const world = makeWorld();
    world.images.contents.set("https://files.example/a.jpg", "photo-a");
    world.images.contents.set("https://files.example/b.jpg", "photo-b");
    seedOpening(world, new Date(2025, 2, 10, 8), "https://files.example/a.jpg");
    seedOpening(world, new Date(2025, 2, 10, 9), "https://files.example/b.jpg");
    world.transport.failNextSend("permanent");

    await run(world);

    expect(world.transport.images.map((sent) => sent.content)).toEqual([
      "photo-b",
    ]);
    expect(world.transport.texts.map((sent) => sent.text)).toEqual([
      `No se pudieron enviar estas fotos:\n- ${LIBRARIAN_PHONE}: 8:00 AM`,
    ]);
    expect(world.transport.emojis).toEqual([]);
  });

  test("still captions a photo when the librarian lookup fails", async () => {
    const world = makeWorld();
    world.images.contents.set("https://files.example/a.jpg", "photo-a");
    seedOpening(world, new Date(2025, 2, 10, 8), "https://files.example/a.jpg");
    world.attendance.failLibrarianLookups = true;

    await run(world);

    expect(world.transport.images[0]?.caption).toBe(
      `${LIBRARIAN_PHONE}: 8:00 AM`
    );
    expect(world.transport.emojis).toHaveLength(1);
  });
});
