import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { FakeAction, FakeTransport } from "./fake";
import type { ChatRef } from "./index";

export interface ReplOptions {
  readonly transport: FakeTransport;
  readonly group?: ChatRef;
  readonly defaultPhone?: string;
  // Starts in the group when true, in the user's direct chat otherwise.
  readonly isGroup?: boolean;
  readonly input?: Readable;
  readonly output?: Writable;
  readonly settleMs?: number;
  // Waits for the bot to finish a line, instead of the fixed delay.
  readonly settle?: () => Promise<void>;
}

function describeAction(action: FakeAction): string {
  if (action.kind === "react") return `[react ${action.emoji}]`;
  if (action.kind === "remove") return `[removed ${action.user.id}]`;

  const { content, payload } = action.send;
  if (content.kind === "text") return content.text;
  if (!("file" in content)) return `[${content.kind}]`;
  const caption = "caption" in content ? content.caption : undefined;
  const label = `[${content.kind} ${payload?.length ?? 0}B]`;
  return caption ? `${label} ${caption}` : label;
}

// Feeds typed lines to a started FakeTransport and prints what it was asked to
// do. Commands: :group [name], :dm, :user <phone>, :admin on|off, :quit.
export async function runRepl(options: ReplOptions): Promise<void> {
  const { transport } = options;
  const output = options.output ?? process.stdout;
  const settleMs = options.settleMs ?? 20;

  let group = options.group ?? transport.groupChat("repl");
  let phone = options.defaultPhone ?? "51999999999";
  let isGroup = options.isGroup ?? true;
  let isAdmin = true;
  let printed = transport.log.length;

  const write = (line: string) => {
    output.write(`${line}\n`);
  };

  const joinGroup = () => {
    const self = transport.groups?.self();
    transport.setGroup(group, [
      { user: transport.user(phone), isAdmin },
      ...(self ? [{ user: self, isAdmin: true }] : []),
    ]);
  };
  joinGroup();

  const printActions = () => {
    for (const action of transport.log.slice(printed)) {
      write(`bot> ${describeAction(action)}`);
    }
    printed = transport.log.length;
  };

  const runCommand = (name: string, argument: string) => {
    if (name === ":group") {
      if (argument) group = transport.groupChat(argument);
      isGroup = true;
      joinGroup();
      write(`[mode: group ${group.id}]`);
    } else if (name === ":dm") {
      isGroup = false;
      write(`[mode: dm ${phone}]`);
    } else if (name === ":user") {
      phone = argument.replace(/\D/g, "") || phone;
      joinGroup();
      write(`[user: ${phone}]`);
    } else if (name === ":admin") {
      isAdmin = argument !== "off";
      joinGroup();
      write(`[admin: ${isAdmin ? "on" : "off"}]`);
    } else {
      write(`[unknown command ${name}]`);
    }
  };

  write(
    "Offline REPL ready (:group [name], :dm, :user <phone>, :admin on|off, :quit)"
  );

  const rl = createInterface({
    input: options.input ?? process.stdin,
    crlfDelay: Infinity,
  });
  try {
    for await (const rawLine of rl) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line === ":quit" || line === ":q" || line === ":exit") break;

      if (line.startsWith(":")) {
        const [name = "", ...rest] = line.split(/\s+/);
        runCommand(name, rest.join(" "));
        continue;
      }

      await transport.receive({
        chat: isGroup ? group : transport.directChat(phone),
        from: phone,
        senderName: "REPL",
        text: line,
      });
      if (options.settle) {
        await options.settle();
      } else if (settleMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, settleMs));
      }
      printActions();
    }
  } finally {
    rl.close();
  }
}
