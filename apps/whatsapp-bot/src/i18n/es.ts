import { Rank } from "../domain/user";
import type { User } from "../domain/user";
import type { Group } from "../domain/group";

export const MESSAGES = {
  errors: {
    permissionDenied: "No tienes permiso para usar este comando.",
    internalError: "Error interno. El equipo ha sido notificado.",
    commandNotFound: "Comando no encontrado.",
    groupOnly: "Este comando solo funciona en grupos.",
    databaseError: "Error de base de datos. Intenta más tarde.",
    groupAlreadyRegistered: "Este grupo ya está registrado.",
    groupNotRegistered: "Este grupo no está registrado. Usa /addgroup primero.",
    groupSubscriptionInactive:
      "Este grupo no tiene una suscripción activa. Pide a un usuario premium que use /addgroup para activarla.",
    botInvalidAction: "Especifica on u off: /bot on",
    botToggleNotAllowed:
      "Solo quien registró el grupo con /addgroup o el dueño del bot puede activar o desactivar el bot.",
    globalMessageRequired:
      "Proporciona el mensaje que deseas enviar: /global <mensaje>",
    sayUnavailable: "El comando /say no está disponible en este momento.",
    sayTextTooLong: "Texto demasiado largo. Límite: 1000 caracteres.",
    kickAdminOnly:
      "Solo los administradores del grupo pueden usar comandos de moderación.",
    moderationSelfRefused: "No puedes moderarte a ti mismo.",
    moderationBotRefused: "No puedo moderarme a mí mismo.",
    featuresUsage: "Uso: /features o /features <on|off> <función>",
    featuresToggleNotAllowed:
      "Solo quien registró el grupo con /addgroup o el dueño del bot puede cambiar las funciones.",
    rateLimited: "Estás enviando comandos muy rápido. Espera unos segundos.",
    texMissingCode: "Falta el código LaTeX.",
    texTooLong: "El código LaTeX es demasiado largo.",
    texCompileFailed: "Hubo un error al procesar el código LaTeX.",
  },

  success: {
    userKicked: "👋 Usuario expulsado.",
    premiumAdded: "Premium otorgado correctamente.",
    groupRegistered:
      "✅ Grupo registrado. Ya puedes usar los comandos en este grupo 🎉.\n\nUsa /help para ver la lista de comandos.",
    botOn: "🤖 El bot se ha activado para este grupo.",
    botOff: "🤖 El bot se ha desactivado para este grupo.",
  },

  info: {
    helpHeader: "🤖 *Comandos del bot*",
    botAlreadyOn: "🤖 Este grupo ya tiene el bot activado.",
    botAlreadyOff: "🤖 El bot ya está desactivado para este grupo.",
    subscriptionHeader: "📋 *Información de tu suscripción*",
    noSubscription: "No tienes una suscripción premium activa.",
    featuresHeader: "⚙️ *Funciones del bot*",
  },
} as const;

export function formatPermissionDenied(requiredRank: Rank): string {
  return `Este comando requiere rango ${Rank[requiredRank]} o superior.`;
}

export function formatPremiumGranted(days: number): string {
  return `${MESSAGES.success.premiumAdded}\n🌟 Se otorgaron ${days} días de premium.`;
}

export function formatGlobalBroadcastResult(
  succeeded: number,
  failed: number
): string {
  return `📢 Mensaje global enviado.\n✅ Entregado a ${succeeded} usuario(s).\n❌ Falló para ${failed} usuario(s).`;
}

export function formatSayVoiceUsed(voiceName: string): string {
  return `Voz utilizada: ${voiceName}`;
}

export function formatFeatureDisabled(featureTitle: string): string {
  return `La función "${featureTitle}" está desactivada en este chat.`;
}

export function formatFeatureNotFound(key: string): string {
  return `Función no encontrada: ${key}`;
}

export function formatFeatureUpdated(title: string, enabled: boolean): string {
  return `${enabled ? "✅" : "⛔"} ${title}: ${enabled ? "activada" : "desactivada"}.`;
}

export function formatModerationWarned(warningCount: number): string {
  return `⚠️ Usuario advertido (${warningCount}). Otra falta provocará la expulsión.`;
}

export function formatModerationDailyCap(limit: number): string {
  return `Se alcanzó el límite diario de expulsiones en este grupo (${limit}).`;
}

export function formatSubscriptionInfo(user: User, groups: Group[]): string {
  const expiryText = user.premiumExpiresAt
    ? user.premiumExpiresAt.toLocaleDateString("es-PE")
    : "Sin fecha";

  const groupsText =
    groups.length === 0
      ? "- No hay grupos registrados actualmente"
      : groups
          .map(
            (g) => `- ${g.groupName} (${g.isActive ? "activo" : "inactivo"})`
          )
          .join("\n");

  return (
    `${MESSAGES.info.subscriptionHeader}\n\n` +
    `🗓️ Fecha de expiración: ${expiryText}\n` +
    `👥 Grupos registrados:\n${groupsText}`
  );
}
