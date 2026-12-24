import assert from "node:assert/strict";
import test from "node:test";
import { askOpenAI } from "./chatgpt.mjs";

test("sends the question and prints only the assistant's text", async (t) => {
  const prompt = "What does API stand for?";
  const answer = "Application Programming Interface.";
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.openai.com/v1/chat/completions");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer test-key");
    assert.equal(options.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(options.body), {
      model: "gpt-4o-mini",
      max_completion_tokens: 1024,
      messages: [{ role: "user", content: prompt }],
    });
    return Response.json({ choices: [{ message: { content: answer } }] });
  });
  assert.equal(await askOpenAI(prompt, "test-key"), answer);
});

test("reports the API error when authentication fails", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { message: "Invalid API key" } }, { status: 401 })
  );
  await assert.rejects(askOpenAI("Hello", "test-key"), /Invalid API key/);
});
