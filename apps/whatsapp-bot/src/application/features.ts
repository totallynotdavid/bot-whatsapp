import type { FeatureDefinition } from "@bot-whatsapp/whatsapp/features";

export const APP_FEATURES: readonly FeatureDefinition[] = [
  {
    key: "sticker",
    title: "Stickers",
    description: "Convierte imágenes, GIFs y videos en stickers.",
    commands: ["sticker"],
  },
  {
    key: "say",
    title: "Notas de voz",
    description: "Convierte texto en notas de voz.",
    commands: ["say"],
  },
  {
    key: "tex",
    title: "LaTeX",
    description: "Renderiza fórmulas LaTeX como imagen.",
    commands: ["tex"],
  },
  {
    key: "moderation",
    title: "Moderación",
    description: "Advertencias y expulsiones con límites diarios.",
    commands: ["kick", "warn"],
  },
];
