export interface ChatKeyEventLike {
  key: string;
  shiftKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean };
}

export type ChatEnterAction = "ignore" | "newline" | "send" | "prevent-empty";

/**
 * Determines how the interviewer chat textarea should respond to a keydown event.
 * - Enter sends the message when not composing and the text is non-empty.
 * - Shift+Enter inserts a newline.
 * - Enter during IME composition is ignored so the IME can commit characters.
 * - Enter on an empty/whitespace-only message prevents adding a blank line without sending.
 */
export function resolveChatKeyAction(event: ChatKeyEventLike, draft: string): ChatEnterAction {
  if (event.key !== "Enter") return "ignore";
  if (event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) return "ignore";
  if (event.shiftKey) return "newline";
  return draft.trim().length > 0 ? "send" : "prevent-empty";
}
