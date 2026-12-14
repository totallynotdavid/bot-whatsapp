import type { Logger } from "@bot-whatsapp/whatsapp";
import type { AttendanceStore } from "./ports/attendance-store";
import type { ImageDownloader, PhotoStorage } from "./ports/photo-storage";
import type { Messaging } from "./ports/messaging";

export interface CommandDeps {
  readonly messaging: Messaging;
  readonly attendance: AttendanceStore;
  readonly photos: PhotoStorage;
  readonly images: ImageDownloader;
  readonly log: Logger;
  readonly now: () => Date;
}
