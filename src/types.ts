export type State =
  | "WAITING_FOR_ACTIVATION"
  | "WAITING_FOR_API_SEND"
  | "WAITING_FOR_REPLY"
  | "WAITING_FOR_REACTION"
  | "COMPLETE";

export interface Handle {
  handle: string;
  is_me?: boolean;
}

export interface MessageData {
  id: string;
  chat: { id: string; owner_handle?: Handle | null };
  direction: "inbound" | "outbound";
  sender_handle: Handle;
  parts: Array<{ type: string; value?: string }>;
  idempotency_key?: string | null;
  reconciled_at?: string;
}

export interface ReactionData {
  chat_id: string;
  message_id: string;
  reaction_type: string;
  custom_emoji?: string | null;
  is_from_me: boolean;
  from: string;
}

export type LinqEvent = {
  api_version: "v3";
  webhook_version: "2026-02-03";
  event_type: string;
  event_id: string;
  data: unknown;
};
