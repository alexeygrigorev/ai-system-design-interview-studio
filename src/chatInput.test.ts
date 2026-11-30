import assert from "node:assert/strict";
import test from "node:test";
import { resolveChatKeyAction } from "./chatInput";

test("Enter sends a non-empty message", () => {
  assert.equal(resolveChatKeyAction({ key: "Enter", shiftKey: false }, "Use a Redis cache"), "send");
});

test("Shift+Enter inserts a newline instead of sending", () => {
  assert.equal(resolveChatKeyAction({ key: "Enter", shiftKey: true }, "Use a Redis cache"), "newline");
});

test("Enter does not send while an IME composition is active", () => {
  assert.equal(
    resolveChatKeyAction({ key: "Enter", shiftKey: false, isComposing: true }, "日本語"),
    "ignore"
  );
  assert.equal(
    resolveChatKeyAction({ key: "Enter", shiftKey: false, nativeEvent: { isComposing: true } }, "日本語"),
    "ignore"
  );
  assert.equal(
    resolveChatKeyAction({ key: "Enter", shiftKey: false, keyCode: 229 }, "日本語"),
    "ignore"
  );
});

test("Enter does not send an empty or whitespace-only message", () => {
  assert.equal(resolveChatKeyAction({ key: "Enter", shiftKey: false }, ""), "prevent-empty");
  assert.equal(resolveChatKeyAction({ key: "Enter", shiftKey: false }, "   \n\t  "), "prevent-empty");
});

test("other keys are ignored", () => {
  assert.equal(resolveChatKeyAction({ key: "a", shiftKey: false }, "hello"), "ignore");
});
