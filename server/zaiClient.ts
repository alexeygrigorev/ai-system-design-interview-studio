export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface CallOptions {
  maxTokens?: number;
  temperature?: number;
}

interface AnthropicTextBlock {
  type?: string;
  text?: string;
}

interface AnthropicResponse {
  error?: { code?: string | number; type?: string; message?: string };
  message?: string;
  content?: AnthropicTextBlock[] | string;
}

const DEFAULT_BASE_URL = "https://api.z.ai/api/anthropic";
const DEFAULT_MODEL = "glm-5.3-flash";
const ANTHROPIC_VERSION = "2023-06-01";

// glm-5.3-flash reasons by default on the Anthropic-compatible endpoint. Its
// thinking block counts against max_tokens, so short calls (the 380-token brief)
// end with stop_reason=max_tokens and no text block at all. The interviewer
// needs fast plain answers, so thinking is off unless ZAI_THINKING=enabled.
function thinkingConfig() {
  const mode = process.env.ZAI_THINKING?.trim().toLowerCase();
  return mode === "enabled" ? { type: "enabled" as const } : { type: "disabled" as const };
}

function buildMessagesUrl(baseUrl: string) {
  const normalized = baseUrl.trim().replace(/\/+$/, "");
  if (normalized.endsWith("/v1/messages")) {
    return normalized;
  }
  if (normalized.endsWith("/v1")) {
    return `${normalized}/messages`;
  }
  return `${normalized}/v1/messages`;
}

function sanitizeProviderText(value: string, apiKey: string) {
  let sanitized = value.replaceAll(apiKey, "[redacted]");
  sanitized = sanitized.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]");
  sanitized = sanitized.replace(/(x-api-key|api[-_ ]?key|authorization)(["'\s:=]+)([^"',\s}]+)/gi, "$1$2[redacted]");
  sanitized = sanitized.replace(/(request\s+headers|headers)(\s*[:=]\s*)([\s\S]+?)(?=\s+(?:request\s+body|request_body|payload)\s*[:=]|$)/gi, "$1$2[redacted]");
  sanitized = sanitized.replace(/(request\s+body|request_body|payload)(\s*[:=]\s*)([\s\S]+)/gi, "$1$2[redacted]");
  return sanitized.slice(0, 500);
}

function providerErrorMessage(body: AnthropicResponse | null, response: Response, apiKey: string) {
  const code = body?.error?.code ?? body?.error?.type;
  const codeText = code ? `, code ${sanitizeProviderText(String(code), apiKey)}` : "";
  const statusText = response.statusText ? ` ${sanitizeProviderText(response.statusText, apiKey)}` : "";
  const providerMessage = body?.error?.message?.trim();
  const messageText = providerMessage ? `: ${sanitizeProviderText(providerMessage, apiKey)}` : "";
  return `Z.AI request failed (HTTP ${response.status}${statusText}${codeText})${messageText}`;
}

export function toAnthropicPayload(messages: ChatMessage[], model: string, options: CallOptions = {}, stream = false) {
  const system = messages
    .filter((message) => message.role === "system")
    .map((message) => message.content.trim())
    .filter(Boolean)
    .join("\n\n");

  const conversation: Array<{ role: "user" | "assistant"; content: string }> = [];

  for (const message of messages) {
    if (message.role === "system") {
      continue;
    }

    const content = message.content.trim();
    if (!content) {
      continue;
    }

    if (conversation.length === 0 && message.role === "assistant") {
      conversation.push({
        role: "user",
        content: "The transcript begins with the assistant's previous message."
      });
    }

    const previous = conversation.at(-1);
    if (previous?.role === message.role) {
      previous.content = `${previous.content}\n\n${content}`;
    } else {
      conversation.push({ role: message.role, content });
    }
  }

  if (conversation.length === 0) {
    throw new Error("Z.AI request failed: no user or assistant messages were provided");
  }

  return {
    model,
    max_tokens: options.maxTokens ?? 2048,
    temperature: options.temperature ?? 0.35,
    thinking: thinkingConfig(),
    ...(stream ? { stream: true } : {}),
    ...(system ? { system } : {}),
    messages: conversation
  };
}

export function parseTextContent(body: AnthropicResponse | null) {
  const content = body?.content;
  if (typeof content === "string") {
    return content.trim();
  }
  if (!Array.isArray(content)) {
    return "";
  }

  return content
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text?.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

export async function callZai(messages: ChatMessage[], options: CallOptions = {}) {
  const apiKey = process.env.ZAI_API_KEY;
  if (!apiKey) {
    throw new Error("ZAI_API_KEY is not configured");
  }

  const baseUrl = process.env.ZAI_BASE_URL?.trim() || DEFAULT_BASE_URL;
  const model = process.env.ZAI_MODEL?.trim() || DEFAULT_MODEL;
  const payload = toAnthropicPayload(messages, model, options);

  let response: Response;
  try {
    response = await fetch(buildMessagesUrl(baseUrl), {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Accept-Language": "en-US,en",
        "anthropic-version": ANTHROPIC_VERSION
      },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new Error("Z.AI request failed: network error contacting provider");
  }

  const body = await response.json().catch(() => null) as AnthropicResponse | null;

  if (!response.ok) {
    throw new Error(providerErrorMessage(body, response, apiKey));
  }

  const content = parseTextContent(body);
  if (!content) {
    const stopReason = (body as { stop_reason?: string } | null)?.stop_reason;
    console.error(`Z.AI empty text: model=${model} stop_reason=${stopReason ?? "unknown"} blocks=${Array.isArray(body?.content) ? body.content.map((block) => block?.type).join(",") : typeof body?.content}`);
    throw new Error("Z.AI returned an empty response");
  }

  return content;
}

export function parseStreamText(line: string) {
  if (!line.startsWith("data:")) return "";
  const payload = line.slice(5).trim();
  if (!payload || payload === "[DONE]") return "";
  try {
    const event = JSON.parse(payload) as {
      type?: string;
      delta?: { type?: string; text?: string };
      content_block?: { type?: string; text?: string };
    };
    // Only visible answer text; thinking_delta / thinking blocks are skipped.
    if (event.type === "content_block_delta") {
      return event.delta?.type === undefined || event.delta.type === "text_delta" ? event.delta?.text ?? "" : "";
    }
    if (event.type === "content_block_start") {
      return event.content_block?.type === "text" ? event.content_block.text ?? "" : "";
    }
    return "";
  } catch {
    return "";
  }
}

export async function* streamZai(messages: ChatMessage[], options: CallOptions = {}) {
  const apiKey = process.env.ZAI_API_KEY;
  if (!apiKey) {
    throw new Error("ZAI_API_KEY is not configured");
  }

  const baseUrl = process.env.ZAI_BASE_URL?.trim() || DEFAULT_BASE_URL;
  const model = process.env.ZAI_MODEL?.trim() || DEFAULT_MODEL;
  const payload = toAnthropicPayload(messages, model, options, true);

  let response: Response;
  try {
    response = await fetch(buildMessagesUrl(baseUrl), {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Accept-Language": "en-US,en",
        "anthropic-version": ANTHROPIC_VERSION
      },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new Error("Z.AI request failed: network error contacting provider");
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null) as AnthropicResponse | null;
    throw new Error(providerErrorMessage(body, response, apiKey));
  }

  if (!response.body) {
    throw new Error("Z.AI returned an empty streaming response");
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let yielded = false;

  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const text = parseStreamText(line);
      if (text) {
        yielded = true;
        yield text;
      }
    }
  }

  buffer += decoder.decode();
  for (const line of buffer.split(/\r?\n/)) {
    const text = parseStreamText(line);
    if (text) {
      yielded = true;
      yield text;
    }
  }

  if (!yielded) {
    console.error(`Z.AI empty stream: model=${model}`);
    throw new Error("Z.AI returned an empty response");
  }
}
