import assert from "node:assert/strict";
import test from "node:test";
import { parseStreamText, parseTextContent, toAnthropicPayload } from "./zaiClient.js";

test("payload disables provider thinking so short max_tokens still yield text", () => {
  delete process.env.ZAI_THINKING;
  const payload = toAnthropicPayload([{ role: "system", content: "s" }, { role: "user", content: "u" }], "glm-5.3-flash", { maxTokens: 380 });
  assert.deepEqual(payload.thinking, { type: "disabled" });
  assert.equal(payload.max_tokens, 380);
  process.env.ZAI_THINKING = "enabled";
  assert.deepEqual(toAnthropicPayload([{ role: "user", content: "u" }], "m").thinking, { type: "enabled" });
  delete process.env.ZAI_THINKING;
});

test("text parsing ignores thinking blocks and deltas", () => {
  assert.equal(parseTextContent({ content: [{ type: "thinking" } as never] }), "");
  assert.equal(parseTextContent({ content: [{ type: "thinking" } as never, { type: "text", text: " hi " }] }), "hi");
  assert.equal(parseStreamText(`data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hmm"}}`), "");
  assert.equal(parseStreamText(`data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}`), "Hi");
  assert.equal(parseStreamText(`data: {"type":"content_block_start","content_block":{"type":"thinking","thinking":""}}`), "");
});
