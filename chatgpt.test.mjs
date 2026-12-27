import assert from "node:assert/strict";
import test from "node:test";
import { PassThrough, Readable } from "node:stream";
import { askOpenAI, parseCli, runChat } from "./chatgpt.mjs";

test("chat remembers replies until /clear or the end of the session", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    requests.push(JSON.parse(request.body).messages);
    return Response.json({ choices: [{ message: { content: "Blue" } }] });
  });
  const output = new PassThrough();
  const input = Readable.from(["Pick a color\nWhy?\n/clear\nHello\nexit\n"]);
  await runChat("test-key", {}, input, output);
  await runChat("test-key", {}, Readable.from(["New chat\n"]), output);
  assert.deepEqual(requests, [
    [{ role: "user", content: "Pick a color" }],
    [
      { role: "user", content: "Pick a color" },
      { role: "assistant", content: "Blue" },
      { role: "user", content: "Why?" },
    ],
    [{ role: "user", content: "Hello" }],
    [{ role: "user", content: "New chat" }],
  ]);
});

test("chat skips blanks, recovers from errors and stops at exit", async (t) => {
  const options = parseCli(["--chat", "--model", "test-model", "--tokens", "200"]);
  assert.equal(options.chat, true);
  assert.throws(() => parseCli(["--chat", "Hello"]), /Usage/);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    requests.push(JSON.parse(request.body));
    if (requests.length === 1) throw new Error("Offline");
    return Response.json({ choices: [{ message: { content: "Welcome" } }] });
  });
  const output = new PassThrough();
  let transcript = "";
  output.on("data", chunk => { transcript += chunk; });
  const input = Readable.from(["\nHello\nRetry\nexit\nIgnored\n"]);
  await runChat("test-key", options, input, output);
  assert.match(transcript, /Error: Offline/);
  assert.match(transcript, /AI: Welcome/);
  assert.match(transcript, /Goodbye!/);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1], {
    model: "test-model",
    max_completion_tokens: 200,
    messages: [{ role: "user", content: "Retry" }],
  });
});

test("passes custom settings to the API and keeps flags out of the prompt", async (t) => {
  const cli = parseCli(["--model", "test-model", "Explain", "AI", "--tokens", "200"]);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.deepEqual(JSON.parse(options.body), {
      model: "test-model",
      max_completion_tokens: 200,
      messages: [{ role: "user", content: "Explain AI" }],
    });
    return Response.json({ choices: [{ message: { content: "OK" } }] });
  });
  await askOpenAI(cli.prompt, "test-key", cli);
});

test("rejects invalid options before sending a request", () => {
  for (const value of ["0", "-1", "2.5", "1e3", "abc", "9007199254740992"]) {
    assert.throws(() => parseCli(["Hello", "--tokens=" + value]), /--tokens/);
  }
  assert.throws(() => parseCli(["Hello", "--model", " "]), /--model/);
  assert.throws(() => parseCli(["Hello", "--tokens"]), /--tokens/);
  assert.throws(() => parseCli(["Hello", "--unknown"]), /--unknown/);
});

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

function streamEvent(content) {
  const data = { choices: [{ delta: { content } }] };
  return `data: ${JSON.stringify(data)}\r\n\r\n`;
}

test("streaming emits text before completion and decodes split UTF-8", async (t) => {
  const options = parseCli(["Hello", "--stream"]);
  const events = [];
  const bytes = new TextEncoder().encode(streamEvent("Hi 🌍"));
  const split = bytes.indexOf(0xf0) + 1;
  let bodyController;
  const body = new ReadableStream({
    start(controller) {
      bodyController = controller;
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split));
    },
  });
  t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.equal(JSON.parse(request.body).stream, true);
    return new Response(body);
  });
  const reply = await askOpenAI(options.prompt, "test-key", options, [], text => {
    events.push(text);
    if (events.length === 1) {
      assert.equal(text, "Hi 🌍");
      bodyController.enqueue(new TextEncoder().encode(streamEvent("!") + "data: [DONE]\n\n"));
      bodyController.close();
    }
  });
  assert.deepEqual(events, ["Hi 🌍", "!"]);
  assert.equal(reply, "Hi 🌍!");
});

test("streamed chat saves complete replies once and recovers from a dropped stream", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    requests.push(JSON.parse(request.body).messages);
    if (requests.length === 2) return new Response(streamEvent("Partial"));
    return new Response(streamEvent("Good") + streamEvent(" day") + "data: [DONE]\n\n");
  });
  const input = Readable.from(["Hello\nDropped\nRetry\nexit\n"]);
  const output = new PassThrough();
  let transcript = "";
  output.on("data", chunk => { transcript += chunk; });
  await runChat("test-key", parseCli(["--chat", "--stream"]), input, output);
  assert.equal(transcript.match(/Good day/g)?.length, 2);
  assert.match(transcript, /AI: Partial\nError: The stream ended/);
  assert.deepEqual(requests[2], [
    { role: "user", content: "Hello" },
    { role: "assistant", content: "Good day" },
    { role: "user", content: "Retry" },
  ]);
});
