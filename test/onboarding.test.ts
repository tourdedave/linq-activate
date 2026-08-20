import assert from "node:assert/strict";
import test from "node:test";
import { Onboarding } from "../src/onboarding.js";
import type { LinqEvent } from "../src/types.js";

const recipient = "+12025550124";
let sequence = 0;

function inbound(id: string, text: string, chatId = "chat-1", from = recipient): LinqEvent {
  return {
    api_version: "v3",
    webhook_version: "2026-02-03",
    event_type: "message.received",
    event_id: id,
    data: {
      id: `message-${id}`,
      chat: { id: chatId },
      direction: "inbound",
      sender_handle: { handle: from, is_me: false },
      parts: [{ type: "text", value: text }],
    },
  };
}

function sent(id: string, messageId: string, chatId = "chat-1", idempotencyKey: string | null = null): LinqEvent {
  return {
    api_version: "v3",
    webhook_version: "2026-02-03",
    event_type: "message.sent",
    event_id: id,
    data: {
      id: messageId,
      chat: { id: chatId },
      direction: "outbound",
      sender_handle: { handle: "+12025550123", is_me: true },
      parts: [{ type: "text", value: "test" }],
      idempotency_key: idempotencyKey,
    },
  };
}

function reaction(id: string, messageId: string, from = recipient): LinqEvent {
  return {
    api_version: "v3",
    webhook_version: "2026-02-03",
    event_type: "reaction.added",
    event_id: id,
    data: { chat_id: "chat-1", message_id: messageId, reaction_type: "like", is_from_me: false, from },
  };
}

function harness() {
  const sends: Array<{ chatId: string; text: string; action: string; eventId: string; id: string }> = [];
  const app = new Onboarding(recipient, "reset demo", async (chatId, text, action, eventId) => {
    const id = `app-${++sequence}`;
    sends.push({ chatId, text, action, eventId, id });
    return id;
  });
  return { app, sends };
}

test("runs the complete deterministic flow and ignores app-originated sent events", async () => {
  const { app, sends } = harness();
  await app.handle(inbound("activate", "activate"));
  assert.equal(app.state, "WAITING_FOR_API_SEND");

  const activatedId = sends[0]!.id;
  assert.equal(await app.handle(sent("own-sent", activatedId, "chat-1", "linq-onboarding:activate:activated")), "ignored");
  assert.equal(app.state, "WAITING_FOR_API_SEND");

  await app.handle(sent("developer-sent", "developer-message"));
  assert.equal(app.state, "WAITING_FOR_REPLY");
  await app.handle(inbound("reply", "hello"));
  assert.equal(app.state, "WAITING_FOR_REACTION");

  const reactionTarget = sends.find((item) => item.action === "reply-prompt")!.id;
  assert.equal(await app.handle(reaction("wrong-reaction", "another-message")), "ignored");
  await app.handle(reaction("reaction", reactionTarget));
  assert.equal(app.state, "COMPLETE");
  assert.deepEqual(sends.map((item) => item.action), ["activated", "api-send", "reply-prompt", "core", "cli", "examples"]);
});

test("deduplicates retries", async () => {
  const { app, sends } = harness();
  const event = inbound("same", "activate");
  assert.equal(await app.handle(event), "handled");
  assert.equal(await app.handle(event), "duplicate");
  assert.equal(sends.length, 1);
});

test("reset takes precedence in every state and only accepts the demo recipient", async () => {
  const { app, sends } = harness();
  await app.handle(inbound("activate-2", "activate"));
  await app.handle(sent("developer-sent-2", "developer-message"));
  assert.equal(app.state, "WAITING_FOR_REPLY");

  assert.equal(await app.handle(inbound("foreign-reset", "reset demo", "chat-1", "+12025550999")), "ignored");
  assert.equal(app.state, "WAITING_FOR_REPLY");
  await app.handle(inbound("reset", "reset demo"));
  assert.equal(app.state, "WAITING_FOR_ACTIVATION");
  assert.equal(sends.at(-1)!.action, "reset");
});

test("ignores unrelated messages and reconciled history", async () => {
  const { app, sends } = harness();
  assert.equal(await app.handle(inbound("unrelated", "hi")), "ignored");
  const old = inbound("old", "activate");
  (old.data as Record<string, unknown>).reconciled_at = "2026-01-01T00:00:00Z";
  assert.equal(await app.handle(old), "ignored");
  assert.equal(sends.length, 0);
});
