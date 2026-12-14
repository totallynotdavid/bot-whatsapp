import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { FakeTransport } from "./fake";

export interface ReplOptions {
  readonly transport: FakeTransport;
  readonly defaultChatId?: string;
  readonly defaultUserId?: string;
  readonly isGroup?: boolean;
  readonly input?: Readable;
  readonly output?: Writable;
  readonly settleMs?: number;
}

/**
 * Interactive offline REPL backed by FakeTransport.
 * Supports :group [id], :dm, :user <phone>, :admin on|off, and :quit.
 */
export async function runRepl(options: ReplOptions): Promise<void> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const settleMs = options.settleMs ?? 20;

  let chatId = options.defaultChatId ?? "120363000000000001@g.us";
  let userId = options.defaultUserId ?? "51999999999";
  let isGroup = options.isGroup ?? chatId.endsWith("@g.us");
  let isAdmin = true;
  let seenEvents = options.transport.events.length;

  const write = (line: string) => {
    output.write(`${line}\n`);
  };

  const syncGroupMembership = () => {
    if (!isGroup) return;
    options.transport.setGroup(chatId, [
      { userId, isAdmin },
      { userId: options.transport.getSelfId() ?? "51900000001", isAdmin: true },
    ]);
  };
  syncGroupMembership();

  const flushOutputs = () => {
    const next = options.transport.events.slice(seenEvents);
    seenEvents = options.transport.events.length;
    for (const ev of next) {
      if (ev.kind === "text") {
        write(`bot> ${ev.detail}`);
      } else if (ev.kind === "reaction") {
        write(`bot> [react ${ev.detail}]`);
      } else if (ev.kind === "sticker") {
        write(`bot> [sticker ${ev.payload?.length ?? 0}B]`);
      } else if (ev.kind === "media") {
        write(`bot> [media ${ev.detail}]`);
      } else if (ev.kind === "remove") {
        write(`bot> [removed ${ev.detail}]`);
      }
    }
  };

  write(
    "Offline REPL ready (:group [id], :dm, :user <phone>, :admin on|off, :quit)"
  );

  const rl = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const rawLine of rl) {
      const line = rawLine.trim();
      if (!line) continue;

      if (line === ":quit" || line === ":q" || line === ":exit") {
        break;
      }

      if (line.startsWith(":group")) {
        const nextChat = line.slice(6).trim();
        if (nextChat) chatId = nextChat;
        else if (!chatId.endsWith("@g.us")) chatId = "120363000000000001@g.us";
        isGroup = true;
        syncGroupMembership();
        write(`[mode: group ${chatId}]`);
        continue;
      }

      if (line === ":dm") {
        isGroup = false;
        chatId = options.transport.toChatId(userId);
        write(`[mode: dm ${chatId}]`);
        continue;
      }

      if (line.startsWith(":user ")) {
        userId = line.slice(6).trim().replace(/\D/g, "") || userId;
        if (!isGroup) chatId = options.transport.toChatId(userId);
        syncGroupMembership();
        write(`[user: ${userId}]`);
        continue;
      }

      if (line === ":admin on" || line === ":admin off") {
        isAdmin = line.endsWith("on");
        syncGroupMembership();
        write(`[admin: ${isAdmin ? "on" : "off"}]`);
        continue;
      }

      await options.transport.deliverMessage({
        chatId,
        senderId: userId,
        senderName: "REPL",
        body: line,
        isGroup,
      });

      if (settleMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, settleMs));
      }
      flushOutputs();
    }
  } finally {
    rl.close();
  }
}
