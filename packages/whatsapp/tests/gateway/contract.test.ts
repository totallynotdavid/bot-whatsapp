import { describeTransportContract } from "../../src/transport/testing";
import { createPair } from "./pair";

describeTransportContract("remote over a gateway", () => {
  const { account, gateway, client } = createPair();

  return {
    transport: client,
    deliver: async (input) => {
      await account.receive({
        chat: input.group ? account.groupChat("one") : undefined,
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
      await gateway.flush();
    },
    sent: () =>
      account.sent.map(({ chat, content, replyTo }) => ({
        chatId: chat.id,
        kind: content.kind,
        text: content.kind === "text" ? content.text : undefined,
        replyToId: replyTo?.id,
      })),
    failNextSend: () => account.failNextSend("transient"),
    endSession: () => void account.endSession(),
    reactions: () =>
      account.reacted.map(({ ref, emoji }) => ({
        messageId: ref.id,
        emoji,
      })),
    setGroup: async (members) => {
      const chat = account.groupChat("two");
      const users = members.map(({ phone }) => account.user(phone));
      account.setGroup(
        chat,
        members.map(({ phone, isAdmin }) => ({
          user: account.user(phone),
          isAdmin,
        }))
      );
      return { chat, users };
    },
    removedIds: () => account.removed.map(({ user }) => user.id),
    revokedIds: () => account.revoked.map((ref) => ref.id),
  };
});
