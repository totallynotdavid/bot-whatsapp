import { Boom } from "@hapi/boom";
import { describe, expect, test } from "vitest";
import { MessageStore } from "../../src/baileys/message-store";
import { BaileysTransport } from "../../src/baileys/transport";
import type { ChatRef, Contact, Inbound } from "../../src/transport";
import { FakeBaileysSocket, silentLogger } from "./fixtures";

const GROUP = "120363000000000000@g.us";
const CHAT: ChatRef = { channel: "whatsapp", id: GROUP, kind: "group" };
const user = (phone: string) => ({ id: `${phone}@s.whatsapp.net`, phone });

async function connect(ignored: readonly string[] = []) {
  const socket = new FakeBaileysSocket();
  const transport = new BaileysTransport({
    channel: "whatsapp",
    connection: {
      connect: async () => {},
      disconnect: async () => {},
      onClose: () => {},
    },
    socket,
    downloadContent: async () => Buffer.from(""),
    logger: silentLogger,
    store: new MessageStore(),
    ignore: ({ user: source }) => ignored.includes(source.id),
  });
  const events: Inbound[] = [];
  await transport.start(async (event) => {
    events.push(event);
  });
  const contacts = (): Contact[] =>
    events.flatMap((event) =>
      event.kind === "contact" ? [event.contact] : []
    );
  return {
    socket,
    transport,
    events,
    contacts,
    groups: transport.groupManagement,
  };
}

describe("presence", () => {
  test("reports who is typing in a chat and ignores plain availability", async () => {
    const { socket, events } = await connect();

    socket.emit("presence.update", {
      id: GROUP,
      presences: {
        "51911111111@s.whatsapp.net": { lastKnownPresence: "composing" },
        "51922222222@s.whatsapp.net": { lastKnownPresence: "available" },
      },
    });

    expect(events).toEqual([
      {
        kind: "typing",
        chat: CHAT,
        user: user("51911111111"),
        state: "composing",
      },
    ]);
  });

  test("shows our own typing and watches a chat", async () => {
    const { socket, transport } = await connect();

    await transport.presence?.compose(CHAT, true);
    await transport.presence?.compose(CHAT, false);
    await transport.presence?.watch(CHAT);

    expect(socket.calls).toEqual([
      ["sendPresenceUpdate", "composing", GROUP],
      ["sendPresenceUpdate", "paused", GROUP],
      ["presenceSubscribe", GROUP],
    ]);
  });
});

describe("group management", () => {
  test("changes only the settings it is given", async () => {
    const { socket, groups } = await connect();

    await groups.configure(CHAT, {
      onlyAdminsSend: true,
      onlyAdminsAdd: false,
      joinApproval: true,
    });

    expect(socket.calls).toEqual([
      ["groupSettingUpdate", GROUP, "announcement"],
      ["groupMemberAddMode", GROUP, "all_member_add"],
      ["groupJoinApprovalMode", GROUP, "on"],
    ]);
  });

  test("a reset invite link replaces the code", async () => {
    const { groups } = await connect();

    expect(await groups.inviteLink(CHAT)).toBe(
      "https://chat.whatsapp.com/current"
    );
    expect(await groups.inviteLink(CHAT, { reset: true })).toBe(
      "https://chat.whatsapp.com/fresh"
    );
  });

  test("names LID members by their listed id", async () => {
    const { socket, groups } = await connect();
    socket.setGroup(GROUP, [
      { userId: "51911111111", lid: "111000111", isAdmin: false },
    ]);

    const outcomes = await groups.updateMembers(
      CHAT,
      [user("51911111111")],
      "promote"
    );

    expect(socket.events).toEqual([`promote:${GROUP}:111000111@lid`]);
    expect(outcomes).toEqual([{ user: user("51911111111"), ok: true }]);
  });

  test("a refused member carries WhatsApp's code", async () => {
    const { socket, groups } = await connect();
    socket.participantStatus = "403";

    const outcomes = await groups.updateMembers(
      CHAT,
      [user("51911111111")],
      "add"
    );

    expect(outcomes).toEqual([
      { user: user("51911111111"), ok: false, reason: "403" },
    ]);
  });

  test("knows it is an admin of a group listed by LID", async () => {
    const { socket, groups } = await connect();
    socket.user = { id: "51900000001:1@s.whatsapp.net", lid: "900:1@lid" };
    socket.setGroup(GROUP, [
      { userId: "51900000001", lid: "900", isAdmin: true, listsPhone: false },
    ]);

    const [group] = await groups.list();

    expect(group?.selfIsAdmin).toBe(true);
    expect(group?.admins[0]?.phone).toBe("51900000001");
  });
});

describe("contacts", () => {
  test("reports saved and push names by phone", async () => {
    const { socket, contacts } = await connect();

    await socket.deliverContacts("contacts.upsert", [
      {
        id: "111000111@lid",
        phoneNumber: "51911111111@s.whatsapp.net",
        name: "Ana",
      },
      { id: "51922222222@s.whatsapp.net", notify: "Beto" },
    ]);

    expect(contacts()).toEqual([
      {
        user: { ...user("51911111111"), privateId: "111000111@lid" },
        savedName: "Ana",
      },
      { user: user("51922222222"), pushName: "Beto" },
    ]);
  });

  test("drops updates without a name and ignored people", async () => {
    const ignored = "51933333333@s.whatsapp.net";
    const { socket, contacts } = await connect([ignored]);

    await socket.deliverContacts("contacts.update", [
      { id: "51922222222@s.whatsapp.net", imgUrl: "changed" },
      { id: ignored, notify: "Blocked" },
    ]);

    expect(contacts()).toEqual([]);
  });

  test("history reports its contacts before its messages", async () => {
    const { socket, events } = await connect();

    await socket.deliverHistory(
      [
        {
          key: { remoteJid: "51911111111@s.whatsapp.net", id: "old" },
          message: { conversation: "hola" },
        },
      ],
      [{ id: "51911111111@s.whatsapp.net", name: "Ana" }]
    );

    await expect
      .poll(() => events.map((event) => event.kind))
      .toEqual(["contact", "message"]);
  });

  test.each([404, 401])(
    "has no picture URL when WhatsApp answers %i",
    async (code) => {
      const { socket, transport } = await connect();
      socket.picture = new Boom("refused", { data: code });

      expect(
        await transport.contacts.pictureUrl!(user("51911111111"))
      ).toBeNull();
    }
  );

  test("other picture failures are not hidden", async () => {
    const { socket, transport } = await connect();
    socket.picture = new Boom("timed out", { data: 500 });

    await expect(
      transport.contacts.pictureUrl!(user("51911111111"))
    ).rejects.toThrow("timed out");
  });
});
