import type { IncomingMessage } from "@bot-whatsapp/whatsapp";
import { describe, expect, test } from "vitest";
import { BaileysTransport } from "../src/transport";
import { FakeBaileysSocket, silentLogger } from "./fixtures";

const GROUP = "120363000000000000@g.us";

function createLidGroup({ listsPhone }: { listsPhone: boolean }) {
  const socket = new FakeBaileysSocket();
  socket.setGroup(GROUP, [
    { userId: "51911111111", lid: "111000111", isAdmin: true, listsPhone },
    { userId: "51922222222", lid: "222000222", isAdmin: false, listsPhone },
    { userId: "51933333333", lid: "333000333", isAdmin: false, listsPhone },
  ]);
  const transport = new BaileysTransport(
    { connect: async () => {}, disconnect: async () => {}, onClose: () => {} },
    socket,
    async () => Buffer.from(""),
    silentLogger
  );
  return { socket, transport };
}

describe.each([
  { listing: "with phone numbers", listsPhone: true },
  { listing: "by LID alone", listsPhone: false },
])("a LID group listed $listing", ({ listsPhone }) => {
  test("reports the sender, mentions and quoted author as phone numbers", async () => {
    const { socket, transport } = createLidGroup({ listsPhone });
    const received: IncomingMessage[] = [];
    transport.onMessage(async (message) => {
      received.push(message);
    });

    await socket.deliverRaw({
      key: {
        remoteJid: GROUP,
        id: "lid-1",
        fromMe: false,
        participant: "111000111@lid",
      },
      message: {
        extendedTextMessage: {
          text: "/kick",
          contextInfo: {
            mentionedJid: ["222000222@lid"],
            stanzaId: "earlier",
            participant: "333000333@lid",
          },
        },
      },
    });

    expect(received[0]).toMatchObject({
      senderId: "51911111111",
      mentionedUserIds: ["51922222222"],
      quotedUserId: "51933333333",
    });
  });

  test("recognizes an admin by phone number", async () => {
    const { transport } = createLidGroup({ listsPhone });

    await expect(transport.isGroupAdmin(GROUP, "51911111111")).resolves.toBe(
      true
    );
    await expect(transport.isGroupAdmin(GROUP, "51922222222")).resolves.toBe(
      false
    );
  });

  test("removes a member under the id the group lists", async () => {
    const { socket, transport } = createLidGroup({ listsPhone });

    await transport.removeParticipant(GROUP, "51922222222");

    expect(socket.events).toContain(`remove:${GROUP}:222000222@lid`);
  });

  test("fails when WhatsApp rejects the removal", async () => {
    const { socket, transport } = createLidGroup({ listsPhone });
    socket.participantStatus = "403";

    await expect(
      transport.removeParticipant(GROUP, "51922222222")
    ).rejects.toThrow("403");
  });
});
