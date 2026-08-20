import assert from "node:assert/strict";
import test from "node:test";
import { Onboarding, type Scheduler, type SendOptions } from "../src/onboarding.js";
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

class FakeScheduler implements Scheduler {
  private now = 0;
  private nextId = 1;
  private readonly tasks = new Map<number, { at: number; callback: () => void }>();

  setTimeout(callback: () => void, delayMs: number) {
    const id = this.nextId++;
    this.tasks.set(id, { at: this.now + delayMs, callback });
    return id as unknown as ReturnType<typeof setTimeout>;
  }

  clearTimeout(timer: ReturnType<typeof setTimeout>) {
    this.tasks.delete(timer as unknown as number);
  }

  async advance(delayMs: number) {
    const target = this.now + delayMs;
    while (true) {
      const next = [...this.tasks.entries()]
        .filter(([, task]) => task.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      this.now = next[1].at;
      this.tasks.delete(next[0]);
      next[1].callback();
      for (let i = 0; i < 10; i++) await Promise.resolve();
    }
    this.now = target;
    for (let i = 0; i < 10; i++) await Promise.resolve();
  }
}

function harness(failAction?: string) {
  const sends: Array<{ chatId: string; text: string; action: string; eventId: string; id: string; options?: SendOptions }> = [];
  const typing: Array<{ action: "start" | "stop"; chatId: string }> = [];
  const scheduler = new FakeScheduler();
  const app = new Onboarding(recipient, "reset demo", async (chatId, text, action, eventId, options) => {
    const id = `app-${++sequence}`;
    sends.push({ chatId, text, action, eventId, id, options });
    if (action === failAction) throw new Error("send failed");
    return id;
  }, {
    start: async (chatId) => { typing.push({ action: "start", chatId }); },
    stop: async (chatId) => { typing.push({ action: "stop", chatId }); },
  }, scheduler);
  return { app, sends, typing, scheduler };
}

test("runs the paced flow with optional Phone UI, confetti, and two typed follow-ups", async () => {
  const { app, sends, typing, scheduler } = harness();
  await app.handle(inbound("activate", "activate"));
  assert.equal(app.state, "WAITING_FOR_API_SEND");

  const activatedId = sends[0]!.id;
  assert.equal(await app.handle(sent("own-sent", activatedId, "chat-1", "linq-onboarding:activate:activated")), "ignored");
  assert.equal(app.state, "WAITING_FOR_API_SEND");

  await app.handle(sent("developer-sent", "developer-message"));
  assert.equal(app.state, "WAITING_FOR_REPLY");
  assert.equal(sends.at(-1)!.text, "Nice — that message came from your API call.\n\nYou can also view and test conversations from Phone UI in the dashboard.\n\nFor now, reply from wherever's convenient — your phone, desktop messaging app, or Phone UI. Any will do.");
  await app.handle(inbound("reply", "hello"));
  assert.equal(app.state, "WAITING_FOR_REACTION");
  assert.equal(sends.at(-1)!.text, "There it is.\n\nYour reply just came back through Linq as a `message.received` webhook event. That's how your app can respond to incoming messages in real time.\n\nNext: react 👍 to this message — from your phone or Phone UI.");

  const reactionTarget = sends.find((item) => item.action === "reply-prompt")!.id;
  assert.equal(await app.handle(reaction("wrong-reaction", "another-message")), "ignored");
  await app.handle(reaction("reaction", reactionTarget));
  assert.equal(app.state, "COMPLETE");
  assert.deepEqual(sends.map((item) => item.action), ["activated", "api-send", "reply-prompt", "core"]);
  assert.equal(sends.at(-1)!.text, "Nice — that 👍 came through too.\n\nYou've now completed the core loop:\n\nsend → view → reply → react 🎉");
  assert.deepEqual(sends.at(-1)!.options, { effect: { type: "screen", name: "confetti" } });

  await scheduler.advance(1_999);
  assert.deepEqual(typing, []);
  await scheduler.advance(1);
  assert.deepEqual(typing.map((item) => item.action), ["start"]);
  assert.equal(sends.length, 4);
  await scheduler.advance(2_500);
  assert.deepEqual(sends.map((item) => item.action), ["activated", "api-send", "reply-prompt", "core", "cli"]);
  assert.deepEqual(typing.map((item) => item.action), ["start", "stop"]);
  await scheduler.advance(3_000);
  assert.deepEqual(typing.map((item) => item.action), ["start", "stop", "start"]);
  await scheduler.advance(2_500);
  assert.deepEqual(sends.map((item) => item.action), ["activated", "api-send", "reply-prompt", "core", "cli", "examples"]);
  assert.deepEqual(typing.map((item) => item.action), ["start", "stop", "start", "stop"]);
  const followUps = sends.filter((item) => item.action === "cli" || item.action === "examples");
  assert.equal(followUps.length, 2);
  assert.equal(followUps[0]!.action, "cli");
  assert.equal(followUps[0]!.text, "If you live in the terminal, there's another tool worth knowing about: the Linq CLI.\n\nSee it in action:\nhttps://www.youtube.com/watch?v=TBzyegR61Ro");
  assert.equal(followUps[1]!.action, "examples");
  assert.match(followUps[1]!.text, /https:\/\/docs\.linqapp\.com\/guides\/resources\/example\//);
  assert.match(followUps[1]!.text, /https:\/\/docs\.linqapp\.com\/getting-started\/best-practices\//);
  assert.match(followUps[1]!.text, /We're excited to see what you build with Linq\.$/);
});

test("a duplicate reaction does not send or schedule the completion sequence twice", async () => {
  const { app, sends, typing, scheduler } = harness();
  await app.handle(inbound("activate-duplicate", "activate"));
  await app.handle(sent("developer-duplicate", "developer-message"));
  await app.handle(inbound("reply-duplicate", "hello"));
  const target = sends.find((item) => item.action === "reply-prompt")!.id;
  const event = reaction("reaction-duplicate", target);
  assert.equal(await app.handle(event), "handled");
  assert.equal(await app.handle(event), "duplicate");
  await scheduler.advance(20_000);
  assert.equal(sends.filter((item) => item.action === "core").length, 1);
  assert.equal(sends.filter((item) => item.action === "cli").length, 1);
  assert.equal(sends.filter((item) => item.action === "examples").length, 1);
  assert.equal(typing.filter((item) => item.action === "start").length, 2);
});

test("reset cancels pending post-activation sends and clears active typing", async () => {
  const { app, sends, typing, scheduler } = harness();
  await app.handle(inbound("activate-reset", "activate"));
  await app.handle(sent("developer-reset", "developer-message"));
  await app.handle(inbound("reply-reset", "hello"));
  const target = sends.find((item) => item.action === "reply-prompt")!.id;
  await app.handle(reaction("reaction-reset", target));
  await scheduler.advance(2_000);
  assert.equal(typing.at(-1)!.action, "start");

  await app.handle(inbound("reset-pending", "reset demo"));
  assert.equal(app.state, "WAITING_FOR_ACTIVATION");
  assert.equal(typing.at(-1)!.action, "stop");
  await scheduler.advance(20_000);
  assert.equal(sends.filter((item) => item.action === "cli").length, 0);
  assert.equal(sends.filter((item) => item.action === "examples").length, 0);
  assert.equal(sends.at(-1)!.action, "reset");
});

test("a delayed send failure still clears the typing indicator", async () => {
  const { app, sends, typing, scheduler } = harness("cli");
  await app.handle(inbound("activate-failure", "activate"));
  await app.handle(sent("developer-failure", "developer-message"));
  await app.handle(inbound("reply-failure", "hello"));
  const target = sends.find((item) => item.action === "reply-prompt")!.id;
  await app.handle(reaction("reaction-failure", target));
  await scheduler.advance(4_500);
  assert.deepEqual(typing.map((item) => item.action), ["start", "stop"]);
  assert.equal(sends.filter((item) => item.action === "examples").length, 0);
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
