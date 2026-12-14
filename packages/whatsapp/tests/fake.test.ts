import { FakeTransport } from "../src/fake";
import { describeTransportContract } from "../src/testing";

describeTransportContract("fake", () => {
  const transport = new FakeTransport();

  return {
    commandPrefix: "/",
    createTransport: () => transport,
    deliverMessage: (input) => transport.deliverMessage(input),
    sentEvents: () => transport.sentSummaries,
    stickerPayload: () =>
      [...transport.events].reverse().find((e) => e.kind === "sticker")
        ?.payload,
    connectionEvents: () => transport.connectionEvents,
    endSession: () => transport.endSession(),
    setGroup: (chatId, participants) =>
      transport.setGroup(chatId, participants),
    setMedia: (messageId, media) =>
      transport.setMedia(messageId, {
        mimeType: media.mimeType,
        buffer: Buffer.from(media.content),
      }),
    failReaction: (messageId) => transport.failReaction(messageId),
  };
});
