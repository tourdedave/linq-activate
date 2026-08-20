import type { LinqEvent, MessageData, ReactionData, State } from "./types.js";

const EXAMPLES_URL = "https://docs.linqapp.com/guides/resources/example/";
const BEST_PRACTICES_URL = "https://docs.linqapp.com/getting-started/best-practices/";

const COPY = {
  activated: "You're live 👋\n\nThis is your new Linq number replying to you.\n\nNext: back in your dashboard, copy the Send a message snippet and run it.",
  apiSend: "Nice — that message came from your API call.\n\nYou can also view and test conversations from Phone UI in the dashboard.\n\nFor now, reply from wherever's convenient — your phone, desktop messaging app, or Phone UI. Any will do.",
  reply: "There it is.\n\nYour reply just came back through Linq as a `message.received` webhook event. That's how your app can respond to incoming messages in real time.\n\nNext: react 👍 to this message — from your phone or Phone UI.",
  core: "Nice — that 👍 came through too.\n\nYou've now completed the core loop:\n\nsend → view → reply → react 🎉",
  cli: "If you live in the terminal, there's another tool worth knowing about: the Linq CLI.\n\nSee it in action:\nhttps://www.youtube.com/watch?v=TBzyegR61Ro",
  examples: `Ready to build something?\n\nLinq has examples for AI agents, bookings, Claude Code, and more:\n${EXAMPLES_URL}\n\nBefore you build for real, take a quick look at Linq's messaging best practices:\n${BEST_PRACTICES_URL}\n\nWe're excited to see what you build with Linq.`,
  reset: "Demo reset. Send `activate` to start again.",
} as const;

export interface SendOptions {
  effect?: { type: "screen"; name: "confetti" };
}

export type SendMessage = (chatId: string, text: string, action: string, eventId: string, options?: SendOptions) => Promise<string>;
export interface TypingIndicators {
  start(chatId: string): Promise<void>;
  stop(chatId: string): Promise<void>;
}
export interface Scheduler {
  setTimeout(callback: () => void, delayMs: number): ReturnType<typeof setTimeout>;
  clearTimeout(timer: ReturnType<typeof setTimeout>): void;
}

const defaultScheduler: Scheduler = { setTimeout, clearTimeout };

export class Onboarding {
  state: State = "WAITING_FOR_ACTIVATION";
  private chatId?: string;
  private expectedReactionMessageId?: string;
  private readonly seenEventIds = new Set<string>();
  private readonly appMessageIds = new Set<string>();
  private readonly pendingTimers = new Map<ReturnType<typeof setTimeout>, (stillActive: boolean) => void>();
  private sequenceGeneration = 0;
  private typingChatId?: string;

  constructor(
    private readonly demoRecipient: string,
    private readonly resetCommand: string,
    private readonly send: SendMessage,
    private readonly typing: TypingIndicators,
    private readonly scheduler: Scheduler = defaultScheduler,
  ) {}

  async handle(event: LinqEvent): Promise<"handled" | "ignored" | "duplicate"> {
    if (this.seenEventIds.has(event.event_id)) return "duplicate";
    this.seenEventIds.add(event.event_id);

    try {
      if (event.event_type === "message.received") {
        return await this.handleInbound(event, event.data as MessageData);
      }
      if (event.event_type === "message.sent") {
        return await this.handleSent(event, event.data as MessageData);
      }
      if (event.event_type === "reaction.added") {
        return await this.handleReaction(event, event.data as ReactionData);
      }
      return "ignored";
    } catch (error) {
      this.seenEventIds.delete(event.event_id);
      throw error;
    }
  }

  private async handleInbound(event: LinqEvent, data: MessageData) {
    if (data.reconciled_at || data.direction !== "inbound" || data.sender_handle?.handle !== this.demoRecipient) {
      return "ignored" as const;
    }

    const text = data.parts.filter((part) => part.type === "text").map((part) => part.value ?? "").join("").trim();
    if (text === this.resetCommand) {
      await this.reset();
      this.chatId = data.chat.id;
      await this.sendTracked(data.chat.id, COPY.reset, "reset", event.event_id);
      return "handled" as const;
    }

    if (this.state === "WAITING_FOR_ACTIVATION" && text === "activate") {
      const id = await this.sendTracked(data.chat.id, COPY.activated, "activated", event.event_id);
      this.chatId = data.chat.id;
      this.appMessageIds.add(id);
      this.transition("WAITING_FOR_API_SEND");
      return "handled" as const;
    }

    if (this.state === "WAITING_FOR_REPLY" && data.chat.id === this.chatId) {
      const id = await this.sendTracked(data.chat.id, COPY.reply, "reply-prompt", event.event_id);
      this.expectedReactionMessageId = id;
      this.transition("WAITING_FOR_REACTION");
      return "handled" as const;
    }
    return "ignored" as const;
  }

  private async handleSent(event: LinqEvent, data: MessageData) {
    const fromThisApp = this.appMessageIds.has(data.id) || data.idempotency_key?.startsWith("linq-onboarding:");
    if (
      this.state !== "WAITING_FOR_API_SEND" ||
      data.direction !== "outbound" ||
      data.chat.id !== this.chatId ||
      fromThisApp
    ) return "ignored" as const;

    await this.sendTracked(data.chat.id, COPY.apiSend, "api-send", event.event_id);
    this.transition("WAITING_FOR_REPLY");
    return "handled" as const;
  }

  private async handleReaction(event: LinqEvent, data: ReactionData) {
    if (
      this.state !== "WAITING_FOR_REACTION" ||
      data.is_from_me ||
      data.from !== this.demoRecipient ||
      data.chat_id !== this.chatId ||
      data.message_id !== this.expectedReactionMessageId
    ) return "ignored" as const;

    await this.sendTracked(data.chat_id, COPY.core, "core", event.event_id, {
      effect: { type: "screen", name: "confetti" },
    });
    this.transition("COMPLETE");
    const generation = ++this.sequenceGeneration;
    void this.runPostActivation(data.chat_id, event.event_id, generation).catch((error) => {
      console.error("post_activation_failed", { error: error instanceof Error ? error.message : "unknown" });
    });
    return "handled" as const;
  }

  private async runPostActivation(chatId: string, eventId: string, generation: number) {
    if (!await this.delay(2_000, generation)) return;
    if (!await this.sendAfterTyping(chatId, COPY.cli, "cli", eventId, generation)) return;
    if (!await this.delay(3_000, generation)) return;
    await this.sendAfterTyping(chatId, COPY.examples, "examples", eventId, generation);
  }

  private async sendAfterTyping(chatId: string, text: string, action: string, eventId: string, generation: number) {
    if (!this.isSequenceActive(generation)) return false;
    try {
      await this.typing.start(chatId);
      this.typingChatId = chatId;
      if (!await this.delay(2_500, generation)) return false;
      if (!this.isSequenceActive(generation)) return false;
      await this.sendTracked(chatId, text, action, eventId);
      return true;
    } finally {
      if (this.typingChatId === chatId) {
        this.typingChatId = undefined;
        await this.stopTypingSafely(chatId);
      }
    }
  }

  private delay(delayMs: number, generation: number) {
    return new Promise<boolean>((resolve) => {
      const timer = this.scheduler.setTimeout(() => {
        this.pendingTimers.delete(timer);
        resolve(this.isSequenceActive(generation));
      }, delayMs);
      this.pendingTimers.set(timer, resolve);
    });
  }

  private isSequenceActive(generation: number) {
    return generation === this.sequenceGeneration && this.state === "COMPLETE";
  }

  private async sendTracked(chatId: string, text: string, action: string, eventId: string, options?: SendOptions) {
    const id = await this.send(chatId, text, action, eventId, options);
    this.appMessageIds.add(id);
    console.info("outgoing_action", { action });
    return id;
  }

  private transition(next: State) {
    const previous = this.state;
    this.state = next;
    console.info("state_transition", { from: previous, to: next });
  }

  private async reset() {
    this.sequenceGeneration++;
    for (const [timer, resolve] of this.pendingTimers) {
      this.scheduler.clearTimeout(timer);
      resolve(false);
    }
    this.pendingTimers.clear();
    const typingChatId = this.typingChatId;
    this.typingChatId = undefined;
    if (typingChatId) await this.stopTypingSafely(typingChatId);
    this.state = "WAITING_FOR_ACTIVATION";
    this.chatId = undefined;
    this.expectedReactionMessageId = undefined;
    this.seenEventIds.clear();
    this.appMessageIds.clear();
    console.info("state_transition", { to: this.state, reason: "reset_command" });
  }

  private async stopTypingSafely(chatId: string) {
    try {
      await this.typing.stop(chatId);
    } catch (error) {
      console.warn("typing_cleanup_failed", { error: error instanceof Error ? error.message : "unknown" });
    }
  }
}
