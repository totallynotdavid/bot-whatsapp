// What a client needs to talk to a gateway host without the Baileys library:
// the wire types, the event signature check and the JSON codec. A Cloudflare
// Worker imports this with nodejs_compat.

export {
  isSigned,
  signedHeaders,
  type CallResult,
  type EventEnvelope,
  type GatewayStatus,
  type MethodCall,
  type SendCall,
} from "./gateway/wire";
export { decodeJson, encodeJson } from "./transport/json";
export type {
  ChatRef,
  Inbound,
  Message,
  MessageRef,
  Outgoing,
  SendOutcome,
  UserRef,
} from "./transport";
