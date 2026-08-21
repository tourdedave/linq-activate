# Linq activation prototype

[**Demo: Watch Linq Activate in action**](https://youtu.be/kKht1QVc4IY?si=8fh9Oc7I2XQr2rg8&t=31)

> **Unofficial prototype:** Not affiliated with or endorsed by Linq.

A deliberately small, single-user onboarding flow that runs through a Linq number.

**Deliberate constraint:** No LLM; a small deterministic state machine built with Linq’s API and webhooks. This is an intentional design decision, not an omission.

It has no frontend, database, or background infrastructure. State and webhook deduplication live in memory and reset when the process restarts.

It targets Linq Partner API **V3** and pins webhook payloads to **`2026-02-03`**.

## Activation flow

`activate` → API send → reply received by webhook → 👍 reaction → CLI video and example resources

1. Text `activate` to the Linq number and receive the onboarding reply.
2. Send a message with Linq’s API, then open Phone UI.
3. Reply from the physical phone; the `message.received` webhook advances the flow.
4. React 👍 to the next message; the `reaction.added` webhook completes the core loop.
5. Receive links to the Linq CLI video, examples, and messaging best practices.

The prototype makes the API/webhook loop tangible through one short conversation. The exact `reset demo` command works at any state when sent by `DEMO_RECIPIENT`; it resets the state machine and webhook deduplication.

## Implementation notes

There is no documented webhook for merely opening Phone UI. The next inbound reply is therefore the observable completion signal for that instructional step.

Every app-originated send has a stable `linq-onboarding:` idempotency key. The service remembers returned message IDs and ignores matching `message.sent` events, while recognizing a developer send as a separate outbound message in the activation chat. Webhook event IDs are retained in memory to suppress delivery retries.

## Running the prototype

The following setup and deployment details are provided for reproducing the work sample; they are not the focus of the project.

### Local setup

Requirements: Node.js 24 and a Linq sandbox with an assigned phone number.

```sh
npm install
cp .env.example .env
```

Set these variables locally, for example with your shell or a `.env` loader:

| Variable | Required | Purpose |
| --- | --- | --- |
| `LINQ_API_KEY` | yes | Linq Partner API bearer token |
| `LINQ_WEBHOOK_SECRET` | yes | `whsec_...` secret returned once when the subscription is created |
| `LINQ_PHONE_NUMBER` | yes | Assigned sandbox Linq number in E.164 format |
| `DEMO_RECIPIENT` | yes | The only physical phone allowed to drive the demo, in E.164 format |
| `RESET_COMMAND` | no | Exact reset text; defaults to `reset demo` |
| `PORT` | no | HTTP port; defaults to `3000` |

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

### Configure the Linq webhook

Create a V3 webhook subscription for these three events:

- `message.received`
- `message.sent`
- `reaction.added`

Pin its target URL to the current webhook schema:

```text
https://YOUR-PUBLIC-URL/webhooks/linq?version=2026-02-03
```

Subscriptions are created through the API. This minimal command also restricts the subscription to the Linq line used by the demo:

```sh
curl -X POST https://api.linqapp.com/api/partner/v3/webhook-subscriptions \
  -H "Authorization: Bearer $LINQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "target_url": "https://YOUR-PUBLIC-URL/webhooks/linq?version=2026-02-03",
    "subscribed_events": ["message.received", "message.sent", "reaction.added"],
    "phone_numbers": ["+1YOUR_LINQ_NUMBER"]
  }'
```

Save the response's `signing_secret` immediately as `LINQ_WEBHOOK_SECRET`; Linq does not return it again. A target URL may be used only once per account.

### Optional Heroku deployment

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

## References

- [Webhooks](https://docs.linqapp.com/guides/webhooks/)
- [Webhook events](https://docs.linqapp.com/guides/webhooks/events/)
- [Reactions](https://docs.linqapp.com/guides/messaging/reactions/)
- [Examples](https://docs.linqapp.com/guides/resources/example/)
- [Best Practices](https://docs.linqapp.com/getting-started/best-practices/)
- [Client SDKs](https://docs.linqapp.com/getting-started/sdks/)

The current docs do not expose a canonical CLI page, so the onboarding keeps the supplied Linq CLI video as its primary CTA.
