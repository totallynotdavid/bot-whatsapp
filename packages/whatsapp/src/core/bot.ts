import type { Inbound, Logger, Message, Transport } from "../transport";
import type { DatabaseSync } from "../sqlite";
import { parseCommand, type CommandInput, type Module } from "./command";
import type { Command, Result } from "./command";
import { Inbox } from "./inbox";
import {
  Outbox,
  type Delivery,
  type SendPolicy,
  type SendRequest,
} from "./outbox";
import type { Router, ToolOffer } from "./tool";

export interface Hooks {
  // Messages this bot answers at all. Every message by default.
  listens?(message: Message): boolean;
  // A result here replaces the command's run.
  guard?(input: CommandInput, command: Command): Promise<Result | null>;
  unknown?(input: CommandInput): Promise<Result | null>;
  // Runs beside the command; its failure never stops the command.
  used?(input: CommandInput): Promise<void>;
  failed?(input: CommandInput, error: Error): Promise<void>;
}

export interface Acknowledgements {
  readonly working?: string;
  readonly done?: string;
  readonly failed?: string;
}

export interface BotOptions {
  readonly transport: Transport;
  readonly db: DatabaseSync;
  readonly log: Logger;
  readonly prefix: string;
  readonly modules: readonly Module[];
  readonly hooks?: Hooks;
  readonly reactions?: Acknowledgements;
  readonly policy?: SendPolicy;
  // Reads direct messages that are not commands. It is never offered a
  // `moderate` tool.
  readonly router?: Router;
}

// One channel: its transport, the commands it answers and its queue of sends.
export class Bot {
  private readonly commands = new Map<string, Command>();
  private readonly offers: ToolOffer[] = [];
  private readonly inbox: Inbox;
  private readonly outbox: Outbox;
  private readonly running = new Set<Promise<void>>();

  constructor(private readonly options: BotOptions) {
    for (const module of options.modules) {
      for (const command of module.commands) {
        for (const name of [command.name, ...(command.aliases ?? [])]) {
          if (this.commands.has(name)) {
            throw new Error(`Command already registered: ${name}`);
          }
          this.commands.set(name, command);
        }
        const { tool } = command;
        if (tool && tool.effect !== "moderate") {
          const { description, input } = tool;
          this.offers.push({ name: command.name, description, input });
        }
      }
    }
    this.inbox = new Inbox(options.db);
    this.outbox = new Outbox({
      transport: options.transport,
      db: options.db,
      log: options.log,
      policy: options.policy,
      lastSeen: (chat) => this.inbox.lastSeen(chat),
    });
  }

  // Resolves once the transport can send and receive. onSessionEnded fires when
  // the session is gone for good.
  async start(onSessionEnded: (reason?: string) => void): Promise<void> {
    await this.options.transport.start(async (event) => {
      this.receive(event, onSessionEnded);
    });
    this.outbox.start();
  }

  // Stops taking events and finishes what it can. Sends that must wait, and
  // sends made after this resolves, stay queued. The transport stays connected
  // until the caller stops it.
  async drain(): Promise<void> {
    await this.options.transport.stopReceiving();
    this.outbox.close();
    await this.idle();
    this.outbox.seal();
  }

  async idle(): Promise<void> {
    while (this.running.size > 0) {
      await Promise.all(this.running);
    }
    await this.outbox.idle();
  }

  send(request: SendRequest): Promise<Delivery> {
    return this.outbox.send(request);
  }

  // The tools that only read, for a front end that has no message, such as MCP.
  get readTools(): readonly ToolOffer[] {
    return this.offers.filter(
      (offer) => this.commands.get(offer.name)?.tool?.effect === "read"
    );
  }

  // Runs one of `readTools` as `caller`, through the same guard as a typed
  // command. The replies are returned, not sent.
  async call(
    name: string,
    input: unknown,
    caller: Pick<Message, "chat" | "sender">
  ): Promise<Result> {
    const command = this.commands.get(name);
    const tool = command?.tool;
    if (!command || tool?.effect !== "read") {
      throw new Error(`Not a read tool: ${name}`);
    }
    const ref = { chat: caller.chat, id: "call" };
    const message = {
      ...caller,
      ref,
      timestamp: new Date(),
      text: "",
      mentions: [],
    };
    const request = this.input(message, name, tool.args(input));
    return (
      (await this.options.hooks?.guard?.(request, command)) ??
      (await command.run(request))
    );
  }

  private receive(
    event: Inbound,
    onSessionEnded: (reason?: string) => void
  ): void {
    if (event.kind === "session") {
      if (event.state === "ended") onSessionEnded(event.reason);
      return;
    }
    if (event.kind !== "message") return;

    const { message } = event;
    if (message.history) return;
    // Any message from the person reopens the reply window, readable or not.
    this.inbox.seen(message.chat, message.timestamp);
    // An unreadable message can arrive again, decrypted, under the same id.
    if (message.unreadable || message.content === "reaction") return;
    if (this.options.hooks?.listens?.(message) === false) return;
    const parsed = parseCommand(message.text, this.options.prefix);
    if (parsed) {
      if (!this.inbox.claim(message.ref)) return;
      this.track(this.execute(this.input(message, parsed.name, parsed.args)));
    } else if (this.routes(message) && this.inbox.claim(message.ref)) {
      this.track(this.route(message));
    }
  }

  // Group text never reaches the router.
  private routes(message: Message): boolean {
    const body = message.text.trim();
    return (
      this.offers.length > 0 &&
      this.options.router !== undefined &&
      message.chat.kind === "direct" &&
      body !== "" &&
      !body.startsWith(this.options.prefix)
    );
  }

  private track(work: Promise<void>): void {
    const run = work
      .catch((error: unknown) =>
        this.warn("Could not process a message", error)
      )
      .finally(() => this.running.delete(run));
    this.running.add(run);
  }

  private async execute(input: CommandInput): Promise<void> {
    try {
      await this.run(input);
    } catch (error) {
      await this.report(input, error);
    }
  }

  // A message the router matches to nothing gets no answer.
  private async route(message: Message): Promise<void> {
    const call = await this.options.router?.(message, this.offers);
    if (!call) return;
    const offered = this.offers.some((offer) => offer.name === call.name);
    const tool = offered ? this.commands.get(call.name)?.tool : undefined;
    if (!tool) throw new Error(`Router chose an unknown tool: ${call.name}`);
    const args = tool.args(call.input);
    await this.execute(this.input(message, call.name, args));
  }

  private async run(input: CommandInput): Promise<void> {
    const { message } = input;
    const command = this.commands.get(input.name);
    if (!command) {
      const result = await this.options.hooks?.unknown?.(input);
      if (result) await this.deliver(input, result);
      return;
    }

    await this.react(message, this.options.reactions?.working);
    const used = this.options.hooks
      ?.used?.(input)
      .catch((error: unknown) =>
        this.warn("Could not record the command", error)
      );
    let succeeded = false;
    try {
      const result =
        (await this.options.hooks?.guard?.(input, command)) ??
        (await command.run(input));
      succeeded = (await this.deliver(input, result)) && !result.failed;
    } finally {
      const { done, failed, working } = this.options.reactions ?? {};
      // An empty emoji takes the working reaction back.
      await this.react(
        message,
        (succeeded ? done : failed) ?? (working ? "" : undefined)
      );
      await used;
    }
  }

  // False when any reply was not sent.
  private async deliver(input: CommandInput, result: Result): Promise<boolean> {
    const outcomes = await Promise.all(
      (result.replies ?? []).map((reply) =>
        this.outbox.send({ chat: input.message.chat, ...reply })
      )
    );
    let delivered = true;
    for (const outcome of outcomes) {
      if (outcome.kind === "sent") continue;
      delivered = false;
      if (outcome.kind === "queued") continue;
      await this.report(
        input,
        new Error(`Send ${outcome.kind}: ${outcome.reason}`)
      );
    }
    return delivered;
  }

  private input(message: Message, name: string, args: string[]): CommandInput {
    let phone: Promise<string | null> | undefined;
    const { contacts } = this.options.transport;
    return {
      message,
      name,
      args,
      actor: {
        user: message.sender,
        phone: () =>
          (phone ??= Promise.resolve(
            message.sender.phone ??
              contacts?.phoneOf(message.sender, message.chat) ??
              null
          )),
      },
    };
  }

  private async react(message: Message, emoji?: string): Promise<void> {
    if (emoji === undefined) return;
    try {
      await this.options.transport.reactions?.react(message.ref, emoji);
    } catch (error) {
      this.warn("Could not react to a message", error);
    }
  }

  private async report(input: CommandInput, error: unknown): Promise<void> {
    const failure = error instanceof Error ? error : new Error(String(error));
    this.options.log("error", "Message processing failed", {
      messageId: input.message.ref.id,
      error: failure.message,
      stack: failure.stack,
    });
    try {
      await this.options.hooks?.failed?.(input, failure);
    } catch (hookError) {
      this.warn("Could not record the failure", hookError);
    }
  }

  private warn(text: string, error: unknown): void {
    this.options.log("warn", text, {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
