# Linq activation prototype

A deliberately small, single-user onboarding flow that runs through a Linq number. It has no frontend, database, LLM, or background infrastructure. State and webhook deduplication live in memory and reset when the process restarts.

It targets Linq Partner API **V3** and pins webhook payloads to **`2026-02-03`**.

## Setup

Requirements: Node.js 22+ and a Linq sandbox with an assigned phone number.

```sh
npm install
cp .env.example .env
```

Set these variables locally (for example with your shell or a `.env` loader) and as Heroku config vars:

| Variable | Required | Purpose |
| --- | --- | --- |
| `LINQ_API_KEY` | yes | Linq Partner API bearer token |
| `LINQ_WEBHOOK_SECRET` | yes | `whsec_...` secret returned once when the subscription is created |
| `LINQ_PHONE_NUMBER` | yes | Assigned sandbox Linq number in E.164 format |
| `DEMO_RECIPIENT` | yes | The only physical phone allowed to drive the demo, in E.164 format |
| `RESET_COMMAND` | no | Exact reset text; defaults to `reset demo` |
| `PORT` | no | HTTP port; Heroku supplies this |

Never commit `.env`; it is ignored by Git.

Run locally:

```sh
npm run dev
```

For a production-style local run:

```sh
npm run build
npm start
```

`GET /health` returns `ok`. Linq sends events to `POST /webhooks/linq`.

## Configure the Linq webhook

Create a V3 webhook subscription for these three events:

- `message.received`
- `message.sent`
- `reaction.added`

Pin its target URL to the current webhook schema:

```text
https://YOUR-APP.herokuapp.com/webhooks/linq?version=2026-02-03
```

Subscriptions are created through the API. This minimal command also restricts the subscription to the Linq line used by the demo:

```sh
curl -X POST https://api.linqapp.com/api/partner/v3/webhook-subscriptions \
  -H "Authorization: Bearer $LINQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "target_url": "https://YOUR-APP.herokuapp.com/webhooks/linq?version=2026-02-03",
    "subscribed_events": ["message.received", "message.sent", "reaction.added"],
    "phone_numbers": ["+1YOUR_LINQ_NUMBER"]
  }'
```

Save the response's `signing_secret` immediately as `LINQ_WEBHOOK_SECRET`; Linq does not return it again. A target URL may be used only once per account.

## Heroku

After creating a Heroku app and connecting this repository:

```sh
heroku config:set \
  LINQ_API_KEY=... \
  LINQ_WEBHOOK_SECRET=whsec_... \
  LINQ_PHONE_NUMBER=+1... \
  DEMO_RECIPIENT=+1...
git push heroku main
```

Heroku runs `npm run build` during the Node build and starts the included `Procfile` command. Check `https://YOUR-APP.herokuapp.com/health`, then configure the webhook URL above.

## Demo flow

1. Deploy/start the app.
2. If needed, text `reset demo` from `DEMO_RECIPIENT`.
3. Text `activate` to the Linq number.
4. Observe the onboarding reply.
5. Run Linq's dashboard **Send a message** snippet to your physical phone.
6. Observe the Phone UI instruction.
7. Open Phone UI in the dashboard.
8. Reply from the physical phone.
9. Observe the webhook explanation, then add a 👍 reaction to that message.
10. Observe the core-loop completion message.
11. Receive the Linq CLI video.
12. Receive the Examples link.

The exact reset command works at any state, but only when it arrives from `DEMO_RECIPIENT`. It resets the state machine and in-memory webhook deduplication, then replies: `Demo reset. Send \`activate\` to start again.`

## Implementation notes

There is no documented webhook for merely opening Phone UI. The next inbound reply is therefore the observable completion signal for that instructional step.

Every app-originated send has a stable `linq-onboarding:` idempotency key. The service also remembers returned message IDs and ignores matching `message.sent` events, while a developer send is recognized as a different outbound message in the activation chat. Webhook event IDs are retained in memory to suppress delivery retries.

Current Linq references:

- [Webhooks](https://docs.linqapp.com/guides/webhooks/)
- [Webhook events](https://docs.linqapp.com/guides/webhooks/events/)
- [Reactions](https://docs.linqapp.com/guides/messaging/reactions/)
- [Examples](https://docs.linqapp.com/guides/resources/example/)
- [Best Practices](https://docs.linqapp.com/getting-started/best-practices/)
- [Client SDKs](https://docs.linqapp.com/getting-started/sdks/)

The current docs do not expose a canonical CLI page, so the onboarding keeps the supplied Linq CLI video as its primary CTA.
