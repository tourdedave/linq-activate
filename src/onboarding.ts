import type { LinqEvent, MessageData, ReactionData, State } from "./types.js";

const WEBHOOKS_URL = "https://docs.linqapp.com/guides/webhooks/";
const EXAMPLES_URL = "https://docs.linqapp.com/guides/resources/example/";

const COPY = {
  activated: "You're live 👋\n\nThis is your new Linq number replying to you.\n\nNext: back in your dashboard, copy the Send a message snippet and run it.",
  apiSend: "Nice — that message came from your API call.\n\nNow open Phone UI in your dashboard. You'll see this conversation there too.\n\nThen reply to this message from your phone.",
  reply: `Got it.\n\nThat reply can be delivered to your app in real time through a webhook.\n\n${WEBHOOKS_URL}\n\nNext: react 👍 to this message.`,
  core: "👍 Got it.\n\nLinq can send and receive reactions programmatically too.\n\nThat's the core loop:\n\nsend → view → reply → react",
  cli: "If you live in the terminal, meet the Linq CLI.\n\nIt gives you a faster way to work with Linq while you're building.\n\nhttps://www.youtube.com/watch?v=TBzyegR61Ro",
  examples: `Ready to build something?\n\nHere are a few things people are already building with Linq:\n\n${EXAMPLES_URL}`,
  reset: "Demo reset. Send `activate` to start again.",
} as const;

export type SendMessage = (chatId: string, text: string, action: string, eventId: string) => Promise<string>;

export class Onboarding {
  state: State = "WAITING_FOR_ACTIVATION";
  private chatId?: string;
  private expectedReactionMessageId?: string;
  private readonly seenEventIds = new Set<string>();
  private readonly appMessageIds = new Set<string>();

  constructor(
    private readonly demoRecipient: string,
    private readonly resetCommand: string,
    private readonly send: SendMessage,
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
      this.reset();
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

    await this.sendTracked(data.chat_id, COPY.core, "core", event.event_id);
    await this.sendTracked(data.chat_id, COPY.cli, "cli", event.event_id);
    await this.sendTracked(data.chat_id, COPY.examples, "examples", event.event_id);
    this.transition("COMPLETE");
    return "handled" as const;
  }

  private async sendTracked(chatId: string, text: string, action: string, eventId: string) {
    const id = await this.send(chatId, text, action, eventId);
    this.appMessageIds.add(id);
    console.info("outgoing_action", { action });
    return id;
  }

  private transition(next: State) {
    const previous = this.state;
    this.state = next;
    console.info("state_transition", { from: previous, to: next });
  }

  private reset() {
    this.state = "WAITING_FOR_ACTIVATION";
    this.chatId = undefined;
    this.expectedReactionMessageId = undefined;
    this.seenEventIds.clear();
    this.appMessageIds.clear();
    console.info("state_transition", { to: this.state, reason: "reset_command" });
  }
}
