import type { Logger } from "@risinghq/whatsapp/logger";
import type { AttendanceStore } from "./ports/attendance-store";
import type { MediaSource } from "./ports/media-source";
import type { ImageDownloader, PhotoStorage } from "./ports/photo-storage";

export interface CommandDeps {
  readonly media: MediaSource;
  readonly attendance: AttendanceStore;
  readonly photos: PhotoStorage;
  readonly images: ImageDownloader;
  readonly log: Logger;
  readonly now: () => Date;
}
