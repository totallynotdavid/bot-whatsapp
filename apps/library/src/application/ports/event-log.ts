import type { Message } from "@risinghq/whatsapp/transport";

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
