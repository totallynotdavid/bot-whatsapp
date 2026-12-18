// What a gateway and its client agree on. The client runs where the Baileys
// library cannot, so this file imports neither it nor a database.
//
//   gateway -> client  POST <events URL>   one signed EventEnvelope
//   client -> gateway  GET  /v1/status     GatewayStatus
//                      POST /v1/send       SendCall -> SendOutcome
//                      POST /v1/call       MethodCall -> CallResult
//                      POST /v1/download   { media } -> the file's bytes
//
// A host serves many sessions. The same calls go to
// /v1/sessions/<channel>/<call>, such as /v1/sessions/shop-1/send.
//                      GET    /v1/sessions            -> GatewayStatus[]
//                      POST   /v1/sessions { channel } -> GatewayStatus
//                      DELETE /v1/sessions/<channel>   -> stops and forgets

import { createHmac } from "node:crypto";
import { sameText } from "../http";
import type {
  ChatRef,
  Inbound,
  MessageRef,
  Outgoing,
  UserRef,
} from "../transport";

export const TIMESTAMP_HEADER = "x-gateway-timestamp";
export const SIGNATURE_HEADER = "x-gateway-signature";

// How far apart the two clocks may be, which bounds how long a captured event
// can be replayed.
const SIGNATURE_TOLERANCE_MS = 5 * 60_000;
const MIN_SECRET_LENGTH = 32;

export interface EventEnvelope {
  // The same on every delivery of one event.
  readonly id: string;
  // The session that produced the event. A gateway holds many sessions and
  // posts them all to one events URL, and the signature covers this field.
  readonly channel: string;
  readonly event: Inbound;
}

export interface SendCall {
  // A gateway sends one key at most once and answers a repeat with the outcome
  // it already has.
  readonly key: string;
  readonly chat: ChatRef;
  readonly content: Outgoing;
  readonly replyTo?: MessageRef;
}

export const METHODS = {
  reactions: ["react"],
  presence: ["compose", "watch"],
  groups: ["isAdmin", "members", "remove"],
  groupManagement: [
    "list",
    "create",
    "rename",
    "describe",
    "setPicture",
    "configure",
    "inviteLink",
    "updateMembers",
    "leave",
  ],
  edits: ["revoke"],
  contacts: ["phoneOf", "pictureUrl"],
} as const;

export interface MethodCall {
  // "<capability>.<method>" from METHODS.
  readonly method: string;
  readonly args: readonly unknown[];
}

export type CallResult =
  | { readonly ok: true; readonly value?: unknown }
  | { readonly ok: false; readonly error: string };

export interface GatewayStatus {
  readonly channel: string;
  readonly session: "starting" | "open" | "reconnecting" | "ended";
  // The pairing code while the account is not linked. It grants access to the
  // account: show it only to an operator.
  readonly qr: string | null;
  readonly self: UserRef | null;
  // Events waiting to be delivered, and those given up on.
  readonly pending: number;
  readonly dead: number;
}

export function requireSecret(name: string, secret: string): void {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`${name} needs at least ${MIN_SECRET_LENGTH} characters`);
  }
}

function signature(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
}

export function signedHeaders(
  secret: string,
  body: string
): Record<string, string> {
  const timestamp = String(Date.now());
  return {
    "content-type": "application/json",
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: signature(secret, timestamp, body),
  };
}

export function isSigned(
  secret: string,
  headers: Headers,
  body: string
): boolean {
  const timestamp = headers.get(TIMESTAMP_HEADER) ?? "";
  const age = Math.abs(Date.now() - Number(timestamp));
  return (
    age <= SIGNATURE_TOLERANCE_MS &&
    sameText(
      headers.get(SIGNATURE_HEADER) ?? "",
      signature(secret, timestamp, body)
    )
  );
}
