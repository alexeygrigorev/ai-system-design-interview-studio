import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { openingQuestion } from "../src/interviewOpening.js";
import { buildTurnMessages } from "./app.js";
import { buildSystemPrompt, type SessionConfig } from "./promptPack.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const session: SessionConfig = {
  level: "senior",
  duration: 45,
  topic: "Design a document assistant",
  persona: "neutral",
  feedbackMode: "end_only",
  constraints: ["The assistant must support private documents."]
};

const personas = {
  supportive: "You are a Supportive Coach interviewer.",
  neutral: "You are a Neutral Evaluator interviewer.",
  adversarial: "You are an Adversarial Challenger interviewer."
} as const;

for (const persona of Object.keys(personas) as SessionConfig["persona"][]) {
  test(`${persona} inherits the live rules and adds only its own persona`, async () => {
    const prompt = await buildSystemPrompt(root, { ...session, persona });
    assert.match(prompt, /Ask exactly one focused question per turn/);
    assert.match(prompt, /Do not bundle sub-questions/);
    assert.match(prompt, /Never accuse the candidate of dodging a question they were not asked separately/);
    assert.match(prompt, /Do not introduce, suggest, or hint at solution mechanisms/);
    assert.match(prompt, /Do not supply options or example answers, even when the candidate is stuck/);
    assert.match(prompt, /Never invent prior failures/);
    assert.match(prompt, /A hypothetical from a previous turn is still hypothetical/);
    assert.match(prompt, /Candidate level: senior\nInterview duration: 45 minutes\nInterview topic: Design a document assistant\nFeedback mode: end_only/);
    assert.match(prompt, /Use the provided problem brief for scenario facts and constraints/);
    assert.doesNotMatch(prompt, /\{\{\w+\}\}/);
    for (const [otherPersona, instruction] of Object.entries(personas)) {
      assert.equal(prompt.includes(instruction), persona === otherPersona);
    }
    assert.match(prompt, /When asked for the final assessment, provide the structured feedback below/);
  });
}

test("an empty transcript prompts the same single opener shown in the UI", async () => {
  const messages = await buildTurnMessages(root, { session, messages: [] });
  assert.ok(messages[2].content.includes(`Opening interviewer question:\n${openingQuestion}\n`));
  assert.ok(messages[2].content.includes("The assistant must support private documents."));
  assert.equal(messages[2].content.match(/\?/g)?.length, 1);
  assert.equal(messages[1].role, "system");
  assert.ok(messages[1].content.endsWith(`Reply verbatim with this opening question and no other text: ${openingQuestion}`));
});

for (const opener of [openingQuestion, "Let's begin. What would you ask or establish first?"]) {
  test(`follow-up uses the candidate's answer after "${opener}"`, async () => {
    const answer = { role: "user", content: "I'd start by clarifying who can access the documents." } as const;
    const priorQuestion = { role: "assistant", content: "Who uses the assistant and what does it do?" } as const;
    const messages = await buildTurnMessages(root, {
      session,
      messages: [{ role: "assistant", content: `Problem: ${session.topic}\n\n${opener}` }, priorQuestion, answer]
    });
    assert.ok(messages.at(-1)!.content.includes(JSON.stringify([priorQuestion, answer])));
    assert.deepEqual(messages.map((message) => message.role), ["system", "system", "user", "user"]);
    assert.equal(messages[1].role, "system");
    const task = messages[1].content;
    assert.match(task, /Ask one short, open follow-up about a single point/);
    assert.match(task, /If the draft asks for both, keep only the first question/);
    assert.match(task, /Leave out possible answers, including examples, alternatives, and mechanisms/);
    assert.match(task, /Ground any premise in the stated problem or established candidate evidence/);
    assert.match(task, /Frame new failure scenarios as hypothetical/);
  });
}
