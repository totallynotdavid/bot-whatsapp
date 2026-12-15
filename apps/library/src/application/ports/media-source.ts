import type { Transport } from "@risinghq/whatsapp/transport";

// Reads the media of a received message.
export type MediaSource = Pick<Transport, "download">;
