import { describe, expect, test } from "vitest";
import type {
  ChatRef,
  Inbound,
  Message,
  MessageRef,
  OutgoingKind,
  Transport,
  UserRef,
} from "./index";

export interface DriverMessage {
  readonly group: boolean;
  readonly fromPhone: string;
  readonly senderName: string;
  readonly text: string;
  readonly mentionPhones?: readonly string[];
  readonly media?: { readonly mimeType: string; readonly content: string };
  // Written on the account owner's phone.
  readonly own?: boolean;
}

export interface SentRecord {
  readonly chatId: string;
  readonly kind: OutgoingKind;
  readonly text?: string;
  readonly replyToId?: string;
}

// Drives one adapter through its library's fake, so nothing connects anywhere.
export interface TransportTestDriver {
  readonly transport: Transport;
  // Resolves once the sink has settled.
  deliver(message: DriverMessage): Promise<void>;
  sent(): readonly SentRecord[];
  // Makes the library reject the next send.
  failNextSend(): void;
  // Both absent for a backend that holds no session, such as an HTTP API.
  // `endSession` makes the library end the session for good.
  endSession?(): void;
  connectionEvents?(): readonly string[];
  // The backend learns a file's size only by downloading it.
  readonly mediaSizeUnknown?: boolean;

  // Required when the transport has `reactions`.
  reactions?(): readonly { messageId: string; emoji: string }[];

  // Required when the transport has `groups`.
  setGroup?(
    members: readonly { phone: string; isAdmin: boolean }[]
  ): Promise<{ chat: ChatRef; users: readonly UserRef[] }>;
  removedIds?(): readonly string[];

  // Required when the transport has `edits`.
  revokedIds?(): readonly string[];
}

// A group message with a mention, or a direct one where there are no groups.
const ping = ({ transport }: TransportTestDriver): DriverMessage => ({
  group: !!transport.groups,
  fromPhone: "51911111111",
  senderName: "Ana",
  text: "/ping now",
  mentionPhones: transport.groups ? ["51922222222"] : [],
});

async function startRecording(driver: TransportTestDriver) {
  const events: Inbound[] = [];
  await driver.transport.start(async (event) => {
    events.push(event);
  });
  const messages = () =>
    events.flatMap((event) =>
      event.kind === "message" ? [event.message] : []
    );
  return { events, messages };
}

async function receiveOne(
  driver: TransportTestDriver,
  input: DriverMessage
): Promise<Message> {
  const { messages } = await startRecording(driver);
  await driver.deliver(input);
  const message = messages()[0];
  if (!message) throw new Error("No message was delivered");
  return message;
}

export function describeTransportContract(
  name: string,
  createDriver: () => TransportTestDriver
): void {
  describe(`${name}: Transport contract`, () => {
    test("start and stop reach the library", async () => {
      const driver = createDriver();
      if (!driver.connectionEvents) return;

      await driver.transport.start(async () => {});
      await driver.transport.stop();

      expect(driver.connectionEvents()).toEqual(["connected", "disconnected"]);
    });

    test("a session the library ends is reported once", async () => {
      const driver = createDriver();
      if (!driver.endSession) return;
      const { events } = await startRecording(driver);

      driver.endSession();

      await expect
        .poll(() =>
          events.filter(
            (event) => event.kind === "session" && event.state === "ended"
          )
        )
        .toHaveLength(1);
    });

    test("stopping on purpose is not reported as an ended session", async () => {
      const driver = createDriver();
      if (!driver.endSession) return;
      const { events } = await startRecording(driver);

      await driver.transport.stop();
      driver.endSession();

      expect(
        events.some(
          (event) => event.kind === "session" && event.state === "ended"
        )
      ).toBe(false);
    });

    test("a message arrives with what commands need", async () => {
      const driver = createDriver();

      const input = ping(driver);

      const message = await receiveOne(driver, input);

      expect(message.text).toBe(input.text);
      expect(message.senderName).toBe(input.senderName);
      expect(message.sender.phone).toBe(input.fromPhone);
      expect(message.chat.kind).toBe(input.group ? "group" : "direct");
      expect(message.chat.channel).toBe(driver.transport.channel);
      expect(message.ref.chat).toEqual(message.chat);
      expect(message.mentions.map((user) => user.phone)).toEqual(
        input.mentionPhones
      );
      expect(message.media).toBeUndefined();
    });

    test("the owner's own messages are not delivered as incoming", async () => {
      const driver = createDriver();
      const { events, messages } = await startRecording(driver);

      await driver.deliver({ ...ping(driver), own: true });

      expect(messages()).toEqual([]);
      expect(events.map((event) => event.kind)).toContain("own-message");
    });

    test("stopReceiving waits for the sink and keeps sending open", async () => {
      const driver = createDriver();
      let release = () => {};
      let received: Message | undefined;
      let entered = () => {};
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      await driver.transport.start(async (event) => {
        if (event.kind !== "message") return;
        received = event.message;
        entered();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      });
      const delivering = driver.deliver(ping(driver));
      await started;

      let stopped = false;
      const stopping = driver.transport.stopReceiving().then(() => {
        stopped = true;
        return stopped;
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(stopped).toBe(false);

      release();
      await Promise.all([delivering, stopping]);
      const outcome = await driver.transport.send(received!.chat, {
        kind: "text",
        text: "done",
      });
      expect(outcome.kind).toBe("sent");
    });

    test("a reply reaches the chat and names the message", async () => {
      const driver = createDriver();
      const message = await receiveOne(driver, ping(driver));

      const outcome = await driver.transport.send(
        message.chat,
        { kind: "text", text: "hola" },
        message.ref
      );

      expect(outcome.kind).toBe("sent");
      expect(outcome.kind === "sent" && outcome.ref.chat).toEqual(message.chat);
      expect(driver.sent()).toEqual([
        {
          chatId: message.chat.id,
          kind: "text",
          text: "hola",
          replyToId: message.ref.id,
        },
      ]);
    });

    test("a ref survives being stored as JSON", async () => {
      const driver = createDriver();
      const message = await receiveOne(driver, ping(driver));
      const ref = JSON.parse(JSON.stringify(message.ref)) as MessageRef;

      const outcome = await driver.transport.send(
        ref.chat,
        { kind: "text", text: "later" },
        ref
      );

      expect(outcome.kind).toBe("sent");
      expect(driver.sent()[0]?.replyToId).toBe(message.ref.id);
    });

    test("a library failure is an outcome, not a rejection", async () => {
      const driver = createDriver();
      const message = await receiveOne(driver, ping(driver));
      driver.failNextSend();

      const outcome = await driver.transport.send(message.chat, {
        kind: "text",
        text: "hola",
      });

      expect(outcome.kind).not.toBe("sent");
    });

    test("content the backend cannot send is a permanent failure", async () => {
      const driver = createDriver();
      const message = await receiveOne(driver, ping(driver));
      if (driver.transport.accepts.has("template")) return;

      const outcome = await driver.transport.send(message.chat, {
        kind: "template",
        name: "welcome",
        language: "es",
        values: [],
      });

      expect(outcome.kind).toBe("permanent");
    });

    test("media arrives described and can be downloaded", async () => {
      const driver = createDriver();

      const message = await receiveOne(driver, {
        ...ping(driver),
        media: { mimeType: "image/png", content: "png" },
      });

      expect(message.media).toMatchObject({
        type: "image",
        mimeType: "image/png",
      });
      expect(message.media?.sizeBytes).toBe(
        driver.mediaSizeUnknown ? undefined : 3
      );
      const downloaded = await driver.transport.download(message.media!);
      expect(downloaded.mimeType).toBe("image/png");
      expect(downloaded.data.toString()).toBe("png");
    });

    test("a typed phone number names a direct chat", () => {
      const { transport } = createDriver();

      const chat = transport.parseChat("+51 900 000 000");

      expect(chat?.kind).toBe("direct");
      expect(chat?.channel).toBe(transport.channel);
      expect(transport.parseChat("not an address")).toBeNull();
    });

    test("reactions reach the message", async () => {
      const driver = createDriver();
      if (!driver.transport.reactions) return;
      const message = await receiveOne(driver, ping(driver));

      await driver.transport.reactions.react(message.ref, "👍");

      expect(driver.reactions!()).toEqual([
        { messageId: message.ref.id, emoji: "👍" },
      ]);
    });

    test("group admin rights and removal follow membership", async () => {
      const driver = createDriver();
      const { groups } = driver.transport;
      if (!groups) return;
      await driver.transport.start(async () => {});
      const { chat, users } = await driver.setGroup!([
        { phone: "51911111111", isAdmin: true },
        { phone: "51922222222", isAdmin: false },
      ]);
      const [admin, member] = users;

      expect(
        (await groups.members(chat)).map(({ user, isAdmin }) => [
          user.id,
          isAdmin,
        ])
      ).toEqual([
        [admin!.id, true],
        [member!.id, false],
      ]);
      expect(await groups.isAdmin(chat, admin!)).toBe(true);
      expect(await groups.isAdmin(chat, member!)).toBe(false);

      await groups.remove(chat, member!);
      expect(driver.removedIds!()).toEqual([member!.id]);
    });

    test("a sent message can be revoked", async () => {
      const driver = createDriver();
      const { edits } = driver.transport;
      if (!edits) return;
      const message = await receiveOne(driver, ping(driver));
      const outcome = await driver.transport.send(message.chat, {
        kind: "text",
        text: "oops",
      });
      if (outcome.kind !== "sent") throw new Error("The send failed");

      await edits.revoke(outcome.ref);

      expect(driver.revokedIds!()).toEqual([outcome.ref.id]);
    });

    test("a group is listed with its admins and answers per member", async () => {
      const driver = createDriver();
      const { groupManagement } = driver.transport;
      if (!groupManagement) return;
      await driver.transport.start(async () => {});
      const { chat, users } = await driver.setGroup!([
        { phone: "51911111111", isAdmin: true },
        { phone: "51922222222", isAdmin: false },
      ]);
      const [admin, member] = users;

      const [group] = await groupManagement.list();

      expect(group).toMatchObject({ chat, size: 2, selfIsAdmin: false });
      expect(group?.admins.map((user) => user.id)).toEqual([admin!.id]);
      expect(
        await groupManagement.updateMembers(chat, [member!], "remove")
      ).toEqual([{ user: member, ok: true }]);
    });

    test("group operations reject a direct chat", async () => {
      const driver = createDriver();
      const { groups } = driver.transport;
      if (!groups) return;
      await driver.transport.start(async () => {});
      const chat = driver.transport.parseChat("51933333333")!;
      const user: UserRef = { id: "51911111111" };

      await expect(groups.isAdmin(chat, user)).rejects.toThrow("not a group");
      await expect(groups.remove(chat, user)).rejects.toThrow("not a group");
    });
  });
}
