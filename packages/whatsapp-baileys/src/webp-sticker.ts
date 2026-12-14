import { toSticker } from "@bot-whatsapp/whatsapp/media";

export async function convertToWebpSticker(
  filePath: string,
  isAnimated: boolean
): Promise<Buffer> {
  return toSticker(filePath, isAnimated);
}
