import { describeTransportContract } from "../../src/transport/testing";
import { FakeTransport } from "../../src/transport/fake";

describeTransportContract("fake", () => {
  const transport = new FakeTransport({
    accepts: ["text", "image", "video", "audio", "document", "sticker"],
  });

  return {
    transport,
    deliver: async (input) => {
      await transport.receive({
        chat: input.group ? transport.groupChat("one") : undefined,
        from: input.fromPhone,
        senderName: input.senderName,
        text: input.text,
        mentions: input.mentionPhones,
        own: input.own,
        media: input.media && {
          type: "image",
          mimeType: input.media.mimeType,
          data: Buffer.from(input.media.content),
        },
      });
    },
    sent: () =>
      transport.sent.map(({ chat, content, replyTo }) => ({
        chatId: chat.id,
        kind: content.kind,
        text: content.kind === "text" ? content.text : undefined,
        replyToId: replyTo?.id,
      })),
    failNextSend: () => transport.failNextSend("transient"),
    endSession: () => void transport.endSession(),
    connectionEvents: () => transport.connectionEvents,
    reactions: () =>
      transport.reacted.map(({ ref, emoji }) => ({
        messageId: ref.id,
        emoji,
      })),
    setGroup: async (members) => {
      const chat = transport.groupChat("two");
      const users = members.map(({ phone }) => transport.user(phone));
      transport.setGroup(
        chat,
        members.map(({ phone, isAdmin }) => ({
          user: transport.user(phone),
          isAdmin,
        }))
      );
      return { chat, users };
    },
    removedIds: () => transport.removed.map(({ user }) => user.id),
    revokedIds: () => transport.revoked.map((ref) => ref.id),
  };
});
