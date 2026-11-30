# Offerwall (offerwall.ad) — temporary provider

While ayeT-Studios reviews the Earnbridge account, offerwall.ad serves as
the offerwall provider. The integration is provider-switched via
`OFFERWALL_PROVIDER`; switching back to ayeT is a config change only —
the ayeT code paths remain intact.

Source of truth: https://offerwall.ad/help (API & Tracking and
Offerwalls & Rewards categories).

## Endpoints

### `GET /v1/offerwall/link`

Authenticated. Returns the hosted wall URL for the signed-in user when
`OFFERWALL_PROVIDER=offerwallad`:

```
https://offerwall.ad/wall/<wall-id>?uid=USER_PUBLIC_ID
```

`uid` is the user's opaque `publicId` — never email, name, or database
ID. offerwall.ad returns it as `subid`/`visitor_subid` in postbacks.

### `POST /v1/callbacks/offerwall-ad`

Public, server-to-server. offerwall.ad sends a JSON webhook for each
conversion lifecycle event (`conversion.approved`, `conversion.held`,
`conversion.released`, `conversion.reversed`, `conversion.rejected`).
Configure it in the dashboard under **Publisher Postbacks** as a
`POST JSON webhook` with the shared callback password enabled and HMAC
signing on.

Request body (macro-substituted JSON; the schema is strict — an
unexpected field means the postback config drifted and the event is
acknowledged as `malformed` rather than processed):

```json
{
  "transaction_id": "...",
  "event_id": "...",
  "event": "conversion.approved",
  "status": "approved",
  "subid": "USER_PUBLIC_ID",
  "visitor_subid": "USER_PUBLIC_ID",
  "conversion_id": 987654,
  "offer_id": 12345,
  "offer_name": "...",
  "click_id": 456789,
  "payout": 1.25,
  "currency": "USD",
  "reward": 1.25,
  "reward_name": "USD",
  "network": "adscend",
  "unix_timestamp": 1796035169,
  "test": false,
  "password": "<shared callback password>"
}
```

Security:

- `X-Offerwall-Ad-Signature: sha256=<hex>` must equal
  HMAC-SHA256 of the **exact raw request body**, keyed with
  `OFFERWALLAD_SIGNING_SECRET` (the postback's separate "signing key").
  `express.json` captures `req.rawBody` for this; re-serializing
  `req.body` would not match.
- The `password` body field must equal `OFFERWALLAD_CALLBACK_SECRET`
  (the postback's "callback password") — a second factor inside the
  signed body.
- The route is excluded from Arcjet bot rules in `app.ts`.

Responses: HTTP `200` acknowledges an accepted callback — processed,
duplicate, unknown user, ignored, or malformed — so the provider does
not retry it. HTTP `403` only for missing/invalid signature or
password. Transient failures such as a database outage return HTTP
`500` so offerwall.ad retries; idempotency makes retries safe. HTTP
`503` when either `OFFERWALLAD_CALLBACK_SECRET` or
`OFFERWALLAD_SIGNING_SECRET` is not configured.

## Processing rules

- **User mapping**: `subid` (fallback `visitor_subid`) → `User.publicId`.
- **Dedupe**: `callbackEvents` stores `transactionId` as
  `<transaction_id>:<event|status>` so lifecycle events sharing a
  `transaction_id` each get recorded while resends dedupe. Financial
  ledger entries key off `offerwallad:<transaction_id>` via the unique
  `externalTransactionId` index (namespaced so IDs cannot collide with
  ayeT transactions), so an approved + released pair can never credit
  twice.
- **Stored payloads**: `rawQuery` keeps the sanitized JSON body with the
  `password` field removed; the password is never persisted.
- **Reward**: only `status === 'approved'` credits. `payout` is parsed
  to micro-USD and the user receives `payout × REWARD_SHARE_BPS /
  10000`. Non-USD `currency` values are recorded as
  `UNSUPPORTED_CURRENCY` errors, never credited at face value.
- **Held/rejected**: recorded, never credited.
- **Reversed**: `status === 'reversed'` (or `event ===
  'conversion.reversed'`) writes a `reversal` ledger entry linked to the
  original reward via `relatedEntryId`, using the same clawback rule as
  ayeT (a full reversal debits exactly the credited amount). A reversal
  that arrives before its reward is stored as `ORIGINAL_NOT_FOUND` and
  applied inside the reward's transaction when the reward commits, so
  it debits exactly once. Reversals may take the balance below zero.
- **Test events** (`test: true`, e.g. the dashboard postback tester):
  recorded, never credited.
- **Unknown status**: recorded as `UNKNOWN_STATUS`, never credited.

## Configuration

| Variable | Purpose |
| --- | --- |
| `OFFERWALL_PROVIDER` | `ayet` or `offerwallad` (default `ayet`) |
| `OFFERWALLAD_WALL_URL` | Hosted wall URL from the offerwall.ad dashboard |
| `OFFERWALLAD_CALLBACK_SECRET` | Shared callback password (body `password` field) |
| `OFFERWALLAD_SIGNING_SECRET` | Signing key for the HMAC signature header |
| `REWARD_SHARE_BPS` | User share of each payout in basis points |
| `CURRENCY_CODE` | Currency stored on ledger entries (default USD) |

## Testing

`src/tests/offerwallad.callback.test.ts` uses `mongodb-memory-server`
and signs payloads exactly like the provider (HMAC-SHA256 over the raw
JSON body). Covered: invalid/missing signature, wrong password, tampered
body, approved credit, cross-event dedupe, held/rejected, tester events,
unknown user, reversal, malformed callback, and the provider-switched
offerwall link.
