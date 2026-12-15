import type { MediaRef } from "@risinghq/whatsapp/transport";
import { LIMITS, MEDIA_TYPES } from "../../config/constants";

const ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set([
  ...MEDIA_TYPES.ALLOWED_IMAGE,
  ...MEDIA_TYPES.ALLOWED_VIDEO,
]);

export function normalizeMimeType(mimeType: string): string {
  return mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
}

// A backend may not know the size before the download.
export function validateMedia(
  media: Pick<MediaRef, "mimeType" | "sizeBytes">
): string | null {
  if ((media.sizeBytes ?? 0) > LIMITS.MEDIA_MAX_BYTES) {
    return `El archivo es muy grande. Máximo ${LIMITS.MEDIA_MAX_MB}MB.`;
  }
  if (!ALLOWED_MIME_TYPES.has(normalizeMimeType(media.mimeType))) {
    return "Tipo de archivo no permitido. Solo imágenes y videos.";
  }
  return null;
}
