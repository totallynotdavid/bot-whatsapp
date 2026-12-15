# Gateway

The gateway (`apps/gateway`) holds one linked WhatsApp account. It relays
messages over signed HTTP and holds no business rules. A client on another
machine uses it as an ordinary [transport](architecture.md#transport).

```bash
cd apps/gateway
cp .env.example .env   # set the two secrets and the events URL
bun start
```

On first launch it prints a QR code to stdout. Scan it in WhatsApp under Linked
devices. The [variables](configuration.md#gateway) set its address and secrets.

## Client

```ts
import { createRemoteTransport } from "@risinghq/whatsapp/remote";

const transport = createRemoteTransport({
  url: "http://10.0.0.5:6100", // the gateway
  apiToken, // GATEWAY_API_TOKEN
  eventSecret, // GATEWAY_EVENT_SECRET
  logger,
});
```

Pass it to `Bot`, and serve `transport.webhook` at `GATEWAY_EVENTS_URL`.

## Network

Keep the gateway on a private network. It serves plain HTTP, and its bearer
token grants full use of the account.

| Route                   | Does                                                  |
| ----------------------- | ----------------------------------------------------- |
| `GET /healthz`          | 200 while linked, else 503. Needs no token.           |
| `GET /v1/status`        | Session state, pairing code, and undelivered events.  |
| `POST /v1/send`         | Sends one message.                                    |
| `POST /v1/call`         | Reactions, groups, group management, edits, contacts. |
| `POST /v1/download`     | Returns the bytes of a received file.                 |
| `POST /v1/events/retry` | Tries the events it gave up on again.                 |

[`wire.ts`](../packages/whatsapp/src/gateway/wire.ts) defines the bodies.

## Delivery

- Every event is written to disk, then posted to `GATEWAY_EVENTS_URL` until it
  answers 2xx. One chat's events arrive in order. A repeat carries the same id.
- Failed deliveries are retried with a growing delay of up to a minute. An event
  older than a day is set aside as `dead` at its next failure.
- Each post is signed with HMAC-SHA256 and is accepted for five minutes.
- A send carries a key. The gateway sends one key at most once and keeps it for
  at least seven days. A send cut off by a restart is reported as `ambiguous`.

## Data

`DATA_DIR` holds the session (`auth/`) and the queues (`gateway.sqlite`). Losing
it unlinks the account and drops undelivered events.

The process exits with code `1` when the session ends for good, such as after
`loggedOut`. Run it under a supervisor that restarts it.
