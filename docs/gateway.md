# Gateway

The gateway (`apps/gateway`) holds many linked WhatsApp accounts, one session
per channel. It relays messages over signed HTTP and holds no business rules. It
does not know who owns a channel. A client on another machine uses one session
as an ordinary [transport](architecture.md#transport).

```bash
cd apps/gateway
cp .env.example .env   # set the two secrets and the events URL
bun start
```

The gateway starts with no sessions. Create one, then read its pairing code:

```bash
curl -X POST -H "authorization: Bearer $GATEWAY_API_TOKEN" \
  -d '{"channel":"shop-1"}' http://127.0.0.1:6100/v1/sessions
curl -H "authorization: Bearer $GATEWAY_API_TOKEN" \
  http://127.0.0.1:6100/v1/sessions/shop-1/status
```

`qr` in the status is the pairing string. Show it as a QR code and scan it in
WhatsApp under Linked devices. The [variables](configuration.md#gateway) set the
address and secrets.

## Client

```ts
import { createRemoteTransport } from "@risinghq/whatsapp/remote";

const transport = createRemoteTransport({
  url: "http://10.0.0.5:6100", // the gateway
  apiToken, // GATEWAY_API_TOKEN
  eventSecret, // GATEWAY_EVENT_SECRET
  channel: "shop-1", // the session to use
  hosted: true, // address /v1/sessions/shop-1/...
  logger,
});
```

Pass it to `Bot`, and serve `transport.webhook` at `GATEWAY_EVENTS_URL`. Every
event names its channel, and a client refuses an event for another channel.

## Network

Keep the gateway on a private network. It serves plain HTTP, and its bearer
token grants full use of every account.

| Route                                      | Does                                                  |
| ------------------------------------------ | ----------------------------------------------------- |
| `GET /healthz`                             | 200 with the session count. Needs no token.           |
| `GET /v1/sessions`                         | The status of every session.                          |
| `POST /v1/sessions`                        | Opens a session for `{channel}`. 201 new, 200 known.  |
| `DELETE /v1/sessions/<channel>`            | Stops the session and deletes its data.               |
| `GET /v1/sessions/<channel>/status`        | Session state, pairing code, and undelivered events.  |
| `POST /v1/sessions/<channel>/send`         | Sends one message.                                    |
| `POST /v1/sessions/<channel>/call`         | Reactions, groups, group management, edits, contacts. |
| `POST /v1/sessions/<channel>/download`     | Returns the bytes of a received file.                 |
| `POST /v1/sessions/<channel>/events/retry` | Tries the events it gave up on again.                 |

A channel is 1 to 40 characters of `a-z`, `0-9` and `-`.
[`wire.ts`](../packages/whatsapp/src/gateway/wire.ts) defines the bodies.

## Delivery

- Every event is written to disk, then posted to `GATEWAY_EVENTS_URL` until it
  answers 2xx. One chat's events arrive in order. A repeat carries the same id.
- Failed deliveries are retried with a growing delay of up to a minute. An event
  older than a day is set aside as `dead` at its next failure.
- Each post is signed with HMAC-SHA256 and is accepted for five minutes.
- A send carries a key. The gateway sends one key at most once and keeps it for
  at least seven days. A send cut off by a restart is reported as `ambiguous`.

## Login copies

The gateway keeps an encrypted copy of each session's `auth/` folder at
`GATEWAY_EVENTS_URL/gateway/auth/<channel>`. It sends the copy with the bearer
token and an `x-gateway-id` header set to `GATEWAY_ID`. AES-GCM seals the copy
with `AUTH_KEY` and binds it to the channel id.

- A copy is made after 30 seconds without a change, and at least every five
  minutes while changes continue. Stopping a session takes a final copy.
  `messages.sqlite` is left out.
- When a session opens with no `creds.json`, the gateway restores the copy
  first. With no copy it pairs afresh. If the store fails, the session does not
  open, so a fresh pairing never replaces a good copy.
- A logout that this process saw erases the copy.

Losing `AUTH_KEY` makes every copy unreadable. Keep it outside the host.

## Data

`DATA_DIR/sessions/<channel>/` holds one session (`auth/`) and its queues
(`gateway.sqlite`). Losing it drops its undelivered events, and unlinks the
account unless a login copy exists. At start the gateway opens every session
found there.

A session whose account is logged out for good stops, and the others keep
running. Deleting a session removes its data. The phone keeps the linked-device
entry until its owner removes it in WhatsApp.
