// Deploy gate: runs the real Express app in-process against Z.AI with the exact
// request shapes the UI uses (brief, streamed turn, turn). Fails on empty text.
// Prints only lengths, stop info and short samples; never the key.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

for (const key of Object.keys(process.env)) if (key.startsWith("AUTH_")) delete process.env[key];
process.env.STUDIO_PASSPHRASE = randomBytes(12).toString("hex");
process.env.SESSION_SECRET = randomBytes(24).toString("hex");
if (!process.env.ZAI_API_KEY) { console.error("ZAI_API_KEY is not set"); process.exit(1); }

const { createApp } = await import("../server/app.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const server = createApp(root).listen(0);
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

let failed = false;
const login = await fetch(`${base}/login`, {
  method: "POST", redirect: "manual",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ passphrase: process.env.STUDIO_PASSPHRASE }).toString()
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
const headers = { "content-type": "application/json", cookie };

const session = { level: "senior", duration: 45, topic: "RAG assistant for customer support tickets", persona: "neutral", feedbackMode: "end_only", constraints: [] };
async function check(name: string, url: string, body: unknown, pick: (text: string) => string) {
  const started = Date.now();
  const res = await fetch(`${base}${url}`, { method: "POST", headers, body: JSON.stringify(body) });
  const raw = await res.text();
  let text = "";
  try { text = pick(raw); } catch { text = ""; }
  const ok = res.status === 200 && text.trim().length > 0 && !raw.includes("[stream error");
  if (!ok) failed = true;
  console.log(`${ok ? "OK  " : "FAIL"} ${name}: http ${res.status}, ${text.trim().length} chars, ${Date.now() - started} ms, sample ${JSON.stringify((text || raw).trim().slice(0, 100))}`);
}

console.log(`model: ${process.env.ZAI_MODEL || "(default from zaiClient)"}`);
await check("brief", "/api/interview/brief", { topic: session.topic, level: session.level, seedConstraints: [] }, (raw) => JSON.parse(raw).brief?.problem ?? "");
await check("turn/stream (opening)", "/api/interview/turn/stream", { session, messages: [] }, (raw) => raw);
await check("turn (follow-up)", "/api/interview/turn", { session, messages: [
  { role: "assistant", content: "What volume of tickets and which channels should the assistant cover?" },
  { role: "user", content: "About 20k tickets a day, email and chat, English and German." }
] }, (raw) => JSON.parse(raw).reply ?? "");

server.close();
console.log(failed ? "RESULT: FAILURE" : "RESULT: SUCCESS");
process.exit(failed ? 1 : 0);
