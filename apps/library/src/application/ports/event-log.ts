import type { Message } from "@bot-whatsapp/transport";

export interface EventLog {
  commandUsed(entry: {
    commandId: string;
    commandName: string;
    message: Message;
    phone: string;
    at: Date;
  }): Promise<void>;

  failed(entry: {
    message: Message;
    phone: string;
    error: unknown;
    at: Date;
  }): Promise<void>;
}
