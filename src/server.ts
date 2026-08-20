import express from "express";
import LinqAPIV3 from "@linqapp/sdk";
import { Onboarding } from "./onboarding.js";
import { verifyWebhook } from "./signature.js";
import type { LinqEvent } from "./types.js";

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

const apiKey = required("LINQ_API_KEY");
const webhookSecret = required("LINQ_WEBHOOK_SECRET");
const phoneNumber = required("LINQ_PHONE_NUMBER");
const demoRecipient = required("DEMO_RECIPIENT");
const resetCommand = process.env.RESET_COMMAND?.trim() || "reset demo";
const e164 = /^\+[1-9]\d{7,14}$/;
if (!e164.test(phoneNumber) || !e164.test(demoRecipient)) throw new Error("Phone numbers must use E.164 format");

const client = new LinqAPIV3({ apiKey });
const onboarding = new Onboarding(demoRecipient, resetCommand, async (chatId, text, action, eventId, options) => {
  const response = await client.chats.messages.send(
    chatId,
    { message: { parts: [{ type: "text", value: text }], effect: options?.effect } },
    { idempotencyKey: `linq-onboarding:${eventId}:${action}` },
  );
  return response.message.id;
}, {
  start: (chatId) => client.chats.typing.start(chatId),
  stop: (chatId) => client.chats.typing.stop(chatId),
});

const app = express();
app.get("/health", (_request, response) => response.status(200).type("text").send("ok"));

app.post("/webhooks/linq", express.raw({ type: "application/json", limit: "256kb" }), async (request, response) => {
  const rawBody = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
  const headers = {
    "webhook-id": request.get("webhook-id") ?? undefined,
    "webhook-timestamp": request.get("webhook-timestamp") ?? undefined,
    "webhook-signature": request.get("webhook-signature") ?? undefined,
  };
  if (!verifyWebhook(webhookSecret, rawBody, headers)) {
    console.warn("webhook_rejected", { reason: "invalid_signature" });
    return response.status(401).json({ error: "invalid signature" });
  }

  let event: LinqEvent;
  try {
    event = JSON.parse(rawBody.toString("utf8")) as LinqEvent;
    if (!event.event_id || !event.event_type || event.api_version !== "v3" || event.webhook_version !== "2026-02-03") {
      throw new Error("invalid envelope");
    }
  } catch {
    return response.status(400).json({ error: "invalid webhook payload" });
  }

  console.info("incoming_event", { event_type: event.event_type, state: onboarding.state });
  try {
    const result = await onboarding.handle(event);
    return response.status(200).json({ received: true, result });
  } catch (error) {
    console.error("webhook_processing_failed", { event_type: event.event_type, error: error instanceof Error ? error.message : "unknown" });
    return response.status(500).json({ error: "webhook processing failed" });
  }
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.info("server_started", { port }));
