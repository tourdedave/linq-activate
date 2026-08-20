import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { verifyWebhook } from "../src/signature.js";

test("verifies a current Standard Webhooks signature", () => {
  const raw = Buffer.from('{"event_id":"event-1"}');
  const key = Buffer.from("test signing key");
  const secret = `whsec_${key.toString("base64")}`;
  const timestamp = "1700000000";
  const signature = createHmac("sha256", key).update(`event-1.${timestamp}.`).update(raw).digest("base64");
  const headers = { "webhook-id": "event-1", "webhook-timestamp": timestamp, "webhook-signature": `v1,${signature}` };
  assert.equal(verifyWebhook(secret, raw, headers, 1700000000 * 1000), true);
  assert.equal(verifyWebhook(secret, Buffer.from("changed"), headers, 1700000000 * 1000), false);
  assert.equal(verifyWebhook(secret, raw, headers, 1700000401 * 1000), false);
});
