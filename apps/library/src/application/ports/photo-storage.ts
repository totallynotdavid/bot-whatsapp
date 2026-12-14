export interface PhotoStorage {
  // Resolves to the public URL of the stored photo.
  upload(managerNumber: string, photo: Buffer): Promise<string>;
}

export interface DownloadedImage {
  readonly filePath: string;
}

export interface ImageDownloader {
  download(url: string): Promise<DownloadedImage>;
}
