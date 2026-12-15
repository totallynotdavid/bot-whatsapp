import type {
  AnyMessageContent,
  GroupMetadata,
  MiscMessageGenerationOptions,
  ParticipantAction,
  WAMessage,
  WAMessageKey,
} from "@whiskeysockets/baileys";
import type {
  BaileysSocket,
  SocketEvents,
  SocketListener,
} from "./socket-types";

type Listeners = {
  [E in keyof SocketEvents]: Set<SocketListener<E>>;
};

export class NotConnectedError extends Error {
  constructor() {
    super("WhatsApp transport is not connected");
  }
}

// Wraps whichever raw socket is currently connected, so the receiver and
// sender can hold one long-lived reference across reconnects instead of a
// direct handle to a socket that gets torn down and rebuilt. `swap`
// re-attaches every listener registered through `ev.on` onto the new
// socket; the old socket is already closed by the time a reconnect
// happens, so nothing needs detaching from it.
export class ReconnectingBaileysSocket implements BaileysSocket {
  private current?: BaileysSocket;
  private readonly listeners: Listeners = {
    "messages.upsert": new Set(),
    "messaging-history.set": new Set(),
  };

  get user(): BaileysSocket["user"] {
    return this.current?.user;
  }

  get signalRepository(): BaileysSocket["signalRepository"] {
    return this.require().signalRepository;
  }

  readonly ev: BaileysSocket["ev"] = {
    on: (event, listener) => {
      this.listeners[event].add(listener);
      this.current?.ev.on(event, listener);
    },
    off: (event, listener) => {
      this.listeners[event].delete(listener);
      this.current?.ev.off(event, listener);
    },
  };

  swap(next: BaileysSocket): void {
    this.current = next;
    this.attach(next, "messages.upsert");
    this.attach(next, "messaging-history.set");
  }

  private attach<E extends keyof SocketEvents>(
    socket: BaileysSocket,
    event: E
  ): void {
    for (const listener of this.listeners[event]) {
      socket.ev.on(event, listener);
    }
  }

  requestPlaceholderResend(
    key: WAMessageKey,
    original?: Partial<WAMessage>
  ): Promise<string | undefined> {
    return this.require().requestPlaceholderResend(key, original);
  }

  updateMediaMessage(message: WAMessage): Promise<WAMessage> {
    return this.require().updateMediaMessage(message);
  }

  private require(): BaileysSocket {
    if (!this.current) throw new NotConnectedError();
    return this.current;
  }

  sendMessage(
    jid: string,
    content: AnyMessageContent,
    options?: MiscMessageGenerationOptions
  ): Promise<WAMessage | undefined> {
    return this.require().sendMessage(jid, content, options);
  }

  groupMetadata(jid: string): Promise<GroupMetadata> {
    return this.require().groupMetadata(jid);
  }

  groupParticipantsUpdate(
    jid: string,
    participants: string[],
    action: ParticipantAction
  ): Promise<readonly { readonly status: string }[]> {
    return this.require().groupParticipantsUpdate(jid, participants, action);
  }

  // A process that never connected has nothing to close.
  async end(error: Error | undefined): Promise<void> {
    await this.current?.end(error);
  }
}
