import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type {
  DownloadedImage,
  ImageDownloader,
  PhotoStorage,
} from "../../application/ports/photo-storage";
import { ATTENDANCE_PHOTO } from "../../config/constants";

function safeSegment(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, "");
  return cleaned || "unknown";
}

export class LocalPhotoStorage implements PhotoStorage {
  private readonly root: string;

  constructor(photosDir: string) {
    this.root = resolve(photosDir);
  }

  async upload(managerNumber: string, photo: Buffer): Promise<string> {
    const folder = safeSegment(managerNumber);
    const relativePath = join(
      folder,
      `${randomUUID()}.${ATTENDANCE_PHOTO.EXTENSION}`
    );
    const absolutePath = resolve(this.root, relativePath);
    await mkdir(resolve(this.root, folder), { recursive: true });
    await writeFile(absolutePath, photo);
    return relativePath;
  }
}

export class LocalPhotoReader implements ImageDownloader {
  private readonly root: string;

  constructor(photosDir: string) {
    this.root = resolve(photosDir);
  }

  async download(key: string): Promise<DownloadedImage> {
    const filePath = resolve(this.root, key);
    if (!filePath.startsWith(this.root + sep)) {
      throw new Error(`Invalid photo path: ${key}`);
    }
    return {
      filePath,
      // Local photos are persisted files, not temp downloads.
      dispose: async () => {},
    };
  }
}
