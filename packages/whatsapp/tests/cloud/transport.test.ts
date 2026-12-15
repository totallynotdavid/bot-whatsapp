import { describe, expect, test } from "vitest";
import type { Inbound, Outgoing } from "../../src/transport";
import {
  describeTransportContract,
  type DriverMessage,
  type TransportTestDriver,
} from "../../src/transport/testing";
import { createFakeCloud, VERIFY_TOKEN } from "./graph-fake";

const ANA = "51911111111";

function createDriver(): TransportTestDriver {
  const cloud = createFakeCloud();
  return {
    transport: cloud.transport,
    mediaSizeUnknown: true,
    async deliver(input: DriverMessage) {
      const media = input.media && {
        id: cloud.addFile(input.media.mimeType, input.media.content),
        mime_type: input.media.mimeType,
        caption: input.text,
      };
      const message = {
        id: cloud.nextId(),
        timestamp: "1800000000",
        ...(media
          ? { type: "image", image: media }
          : { type: "text", text: { body: input.text } }),
      };
      const value = input.own
        ? {
            message_echoes: [
              { ...message, from: cloud.BUSINESS, to: input.fromPhone },
            ],
          }
        : {
            contacts: [
              { wa_id: input.fromPhone, profile: { name: input.senderName } },
            ],
            messages: [{ ...message, from: input.fromPhone }],
          };
      await cloud.post(value);
    },
    sent: () =>
      cloud.calls
        .filter((call) => call.type !== "reaction")
        .map((call) => ({
          chatId: call["to"] as string,
          kind: call.type as "text",
          text: (call["text"] as { body?: string } | undefined)?.body,
          replyToId: (call["context"] as { message_id?: string } | undefined)
            ?.message_id,
        })),
    failNextSend: () =>
      cloud.failNext(() => new Response("down", { status: 500 })),
    reactions: () =>
      cloud.calls
        .filter((call) => call.type === "reaction")
        .map((call) => {
          const { message_id, emoji } = call["reaction"] as {
            message_id: string;
            emoji: string;
          };
          return { messageId: message_id, emoji };
        }),
  };
}

describeTransportContract("cloud", createDriver);

async function started() {
  const cloud = createFakeCloud();
  const events: Inbound[] = [];
  await cloud.transport.start(async (event) => {
    events.push(event);
  });
  return { ...cloud, events };
}

const incoming = (fields: Record<string, unknown>) => ({
  messages: [{ id: "wamid.1", from: ANA, timestamp: "1800000000", ...fields }],
});

const chat = { channel: "cloud", id: ANA, kind: "direct" } as const;

describe("cloud webhook", () => {
  const handshake = (token: string) =>
    createFakeCloud().transport.webhook(
      new Request(
        `https://bot.test/webhook?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=42`
      )
    );

  test("answers Meta's subscription handshake only with the token", async () => {
    const accepted = await handshake(VERIFY_TOKEN);
    expect([accepted.status, await accepted.text()]).toEqual([200, "42"]);
    expect((await handshake("guess")).status).toBe(403);
  });

  test("rejects a delivery signed with another secret", async () => {
    const { post, events } = await started();

    const response = await post(
      incoming({ type: "text", text: { body: "hi" } }),
      { secret: "other" }
    );

    expect(response.status).toBe(401);
    expect(events).toEqual([]);
  });

  test("asks Meta to deliver again when the event was not taken", async () => {
    const cloud = createFakeCloud();
    const value = incoming({ type: "text", text: { body: "hi" } });
    expect((await cloud.post(value)).status).toBe(503);

    await cloud.transport.start(async () => {
      throw new Error("disk full");
    });
    expect((await cloud.post(value)).status).toBe(500);

    await cloud.transport.stopReceiving();
    expect((await cloud.post(value)).status).toBe(503);
  });

  test("ignores events for another phone number", async () => {
    const { post, events } = await started();

    const response = await post(
      incoming({ type: "text", text: { body: "hi" } }),
      { phoneNumberId: "222" }
    );

    expect(response.status).toBe(200);
    expect(events).toEqual([]);
  });

  test("a button press reads as its title and carries its id", async () => {
    const { post, events } = await started();

    await post(
      incoming({
        type: "interactive",
        interactive: { button_reply: { id: "yes", title: "Sí" } },
      })
    );
    await post(
      incoming({
        type: "button",
        button: { text: "Inscribirme", payload: "enroll" },
      })
    );

    expect(events).toMatchObject([
      { message: { text: "Sí", buttonId: "yes" } },
      { message: { text: "Inscribirme", buttonId: "enroll" } },
    ]);
  });

  test("a reaction names its target, an unsupported type is unreadable", async () => {
    const { post, events } = await started();

    await post(
      incoming({
        type: "reaction",
        reaction: { message_id: "wamid.1", emoji: "👍" },
      })
    );
    await post(incoming({ type: "unsupported" }));
    await post(incoming({ type: "location", location: {} }));

    expect(events).toMatchObject([
      {
        message: {
          content: "reaction",
          text: "👍",
          quoted: { ref: { id: "wamid.1" } },
        },
      },
      { message: { unreadable: true } },
      { message: { text: "", content: "location" } },
    ]);
    expect(events[2]).not.toHaveProperty("message.unreadable", true);
  });

  test("delivery reports carry the ref of the send", async () => {
    const { post, events, logs } = await started();

    await post({
      statuses: [
        {
          id: "wamid.9",
          status: "failed",
          recipient_id: ANA,
          timestamp: "1800000000",
          errors: [{ code: 131047, title: "Re-engagement message" }],
        },
      ],
    });

    expect(events).toEqual([
      { kind: "status", ref: { chat, id: "wamid.9" }, status: "failed" },
    ]);
    expect(logs[0]).toContain("131047");
  });
});

describe("cloud sends", () => {
  test("start rejects a token Graph refuses", async () => {
    const { transport } = createFakeCloud({ accessToken: "expired" });

    await expect(transport.start(async () => {})).rejects.toThrow(
      "Invalid token"
    );
  });

  const refusal = (status: number, code: number) => () =>
    Response.json({ error: { code, message: "no" } }, { status });

  test.each([
    ["a server error", "transient", refusal(503, 2)],
    ["a throughput limit", "transient", refusal(400, 130429)],
    ["a closed reply window", "permanent", refusal(400, 131047)],
    ["a success without an id", "ambiguous", () => Response.json({})],
    [
      "a lost connection",
      "ambiguous",
      () => {
        throw new TypeError("socket closed");
      },
    ],
  ])("%s is %s", async (_case, kind, respond) => {
    const { transport, failNext } = await started();
    failNext(respond);

    const outcome = await transport.send(chat, { kind: "text", text: "hola" });

    expect(outcome.kind).toBe(kind);
  });

  test("a file is uploaded with its type and name, then sent by id", async () => {
    const { transport, uploads, calls } = await started();

    await transport.send(chat, {
      kind: "document",
      file: { source: Buffer.from("%PDF"), name: "silabo.pdf" },
      caption: "Sílabo",
    });

    expect(uploads).toEqual([
      { type: "application/pdf", name: "silabo.pdf", content: "%PDF" },
    ]);
    expect(calls[0]).toMatchObject({
      to: ANA,
      type: "document",
      document: { id: "media1", filename: "silabo.pdf", caption: "Sílabo" },
    });
  });

  test("a failed upload can be tried again", async () => {
    const { transport, failNext, calls } = await started();
    failNext(() => {
      throw new TypeError("socket closed");
    });

    const outcome = await transport.send(chat, {
      kind: "image",
      file: { source: Buffer.from("x") },
    });

    expect(outcome.kind).toBe("transient");
    expect(calls).toEqual([]);
  });

  test.each<[Outgoing, object]>([
    [
      { kind: "buttons", text: "¿Vas?", buttons: [{ id: "y", title: "Sí" }] },
      {
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: "¿Vas?" },
          action: {
            buttons: [{ type: "reply", reply: { id: "y", title: "Sí" } }],
          },
        },
      },
    ],
    [
      { kind: "template", name: "recordatorio", language: "es", values: ["a"] },
      {
        type: "template",
        template: {
          name: "recordatorio",
          language: { code: "es" },
          components: [
            { type: "body", parameters: [{ type: "text", text: "a" }] },
          ],
        },
      },
    ],
  ])("sends %o in Graph's shape", async (content, body) => {
    const { transport, calls } = await started();

    await transport.send(chat, content);

    expect(calls[0]).toMatchObject({ messaging_product: "whatsapp", ...body });
  });
});
