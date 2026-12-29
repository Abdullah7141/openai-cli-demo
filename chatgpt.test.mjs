import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PassThrough, Readable } from "node:stream";
import { askOpenAI, parseCli, runChat } from "./chatgpt.mjs";
import { calculate } from "./calculator.mjs";

function calculatorCall(operation, a, b) {
  return {
    id: "math-1",
    type: "function",
    function: { name: "calculate", arguments: JSON.stringify({ operation, a, b }) },
  };
}

test("calculator accepts only supported arithmetic on finite numbers", () => {
  for (const [operation, expected] of Object.entries({ add: 8, subtract: 4, multiply: 12, divide: 3 })) {
    assert.equal(calculate(calculatorCall(operation, 6, 2)).content, String(expected));
  }
  assert.throws(() => calculate(calculatorCall("divide", 1, 0)), /zero/);
  assert.throws(() => calculate(calculatorCall("add", "1", 2)), /Invalid/);
  assert.throws(() => calculate(calculatorCall("eval", 1, 2)), /Invalid/);
  assert.throws(() => calculate(calculatorCall("multiply", 1e300, 1e300)), /range/);
});

for (const stream of [false, true]) {
  test(`calculator returns the correct tool result with streaming set to ${stream}`, async (t) => {
    const requests = [];
    const call = calculatorCall("multiply", 0.18, 2450);
    const usage = { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 };
    t.mock.method(globalThis, "fetch", async (url, request) => {
      requests.push(JSON.parse(request.body));
      const first = requests.length === 1;
      if (!stream) {
        const message = first ? { tool_calls: [call] } : { content: "441" };
        return Response.json({ choices: [{ message }], usage });
      }
      const args = call.function.arguments;
      const parts = [
        { ...call, index: 0, function: { name: "calculate", arguments: args.slice(0, 12) } },
        { index: 0, function: { arguments: args.slice(12) } },
      ];
      const events = first ? parts.map(part => {
        const delta = { tool_calls: [part] };
        return `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;
      }).join("") : streamEvent("441");
      return new Response(events + `data: ${JSON.stringify({ usage })}\n\ndata: [DONE]\n\n`);
    });
    const options = parseCli(["--chat", "--calculator", "--usage"]);
    options.stream = stream;
    const output = new PassThrough();
    let transcript = "";
    output.on("data", chunk => { transcript += chunk; });
    await runChat("test-key", options, Readable.from(["18% of 2450?\nAgain\nexit\n"]), output);
    assert.equal(requests[0].tools[0].function.name, "calculate");
    assert.deepEqual(requests[1].messages.at(-2).tool_calls, [call]);
    assert.deepEqual(requests[1].messages.at(-1), { role: "tool", tool_call_id: call.id, content: "441" });
    assert.deepEqual(requests[2].messages.map(m => m.role), ["user", "assistant", "user"]);
    assert.equal(transcript.match(/Tokens: 8 input/g)?.length, 3);
  });
}

test("repeated calculator calls stop after four calculations", async (t) => {
  const message = { tool_calls: [calculatorCall("add", 1, 2)] };
  const fetchMock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ choices: [{ message }] }));
  await assert.rejects(askOpenAI("Add", "test-key", { calculator: true }), /limit/);
  assert.equal(fetchMock.mock.callCount(), 5);
});

test("single prompts accept instructions separately from the question", async (t) => {
  const options = parseCli(["Explain closures", "--system", "  Use examples.  "]);
  assert.throws(() => parseCli(["Hello", "--system", " "]), /--system/);
  assert.throws(() => parseCli(["Hello", "--system"]), /--system/);
  t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.deepEqual(JSON.parse(request.body).messages, [
      { role: "system", content: "Use examples." },
      { role: "user", content: "Explain closures" },
    ]);
    return Response.json({ choices: [{ message: { content: "OK" } }] });
  });
  await askOpenAI(options.prompt, "test-key", options);
});

test("streamed chat keeps one system prompt across clear and load without saving it", async (t) => {
  const historyDir = await mkdtemp(join(tmpdir(), "cli-system-"));
  t.after(() => rm(historyDir, { recursive: true, force: true }));
  const options = parseCli(["--chat", "--stream", "--system", "Be concise."]);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    requests.push(JSON.parse(request.body).messages);
    return new Response(streamEvent("OK") + "data: [DONE]\n\n");
  });
  const input = Readable.from(["First\n/save\n/clear\nSecond\n/load\nThird\nexit\n"]);
  await runChat("test-key", { ...options, historyDir }, input, new PassThrough());
  const system = { role: "system", content: "Be concise." };
  const first = { role: "user", content: "First" };
  const history = [first, { role: "assistant", content: "OK" }];
  assert.deepEqual(JSON.parse(await readFile(join(historyDir, "default.json"), "utf8")), history);
  assert.deepEqual(requests, [
    [system, first],
    [system, { role: "user", content: "Second" }],
    [system, ...history, { role: "user", content: "Third" }],
  ]);
});

test("saved chats resume across sessions and invalid loads preserve context", async (t) => {
  const historyDir = await mkdtemp(join(tmpdir(), "cli-history-"));
  t.after(() => rm(historyDir, { recursive: true, force: true }));
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    requests.push(JSON.parse(request.body).messages);
    return Response.json({ choices: [{ message: { content: "Tokyo" } }] });
  });
  const output = new PassThrough();
  const session = commands => runChat("test-key", { chat: true, historyDir },
    Readable.from([commands + "\nexit\n"]), output);
  await session("Capital of Japan?\n/save study\n/clear\n/save");
  const exchange = [
    { role: "user", content: "Capital of Japan?" },
    { role: "assistant", content: "Tokyo" },
  ];
  const saved = async name => JSON.parse(await readFile(join(historyDir, name + ".json"), "utf8"));
  assert.deepEqual(await saved("study"), exchange);
  assert.deepEqual(await saved("default"), []);
  await writeFile(join(historyDir, "bad.json"), '[{"role":"system"},{}]');
  await session("/load study\n/load bad\n/load missing\n/save ../invalid\nWhich island?\n/save\n/clear\n/load\nWhy?");
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[1], [...exchange, { role: "user", content: "Which island?" }]);
  assert.deepEqual(requests[2], [
    ...requests[1], { role: "assistant", content: "Tokyo" }, { role: "user", content: "Why?" },
  ]);
});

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

for (const stream of [false, true]) {
  test(`--usage reports per-request counts in ${stream ? "streaming" : "regular"} chat`, async (t) => {
    const requests = [];
    t.mock.method(globalThis, "fetch", async (url, request) => {
      requests.push(JSON.parse(request.body));
      const usage = requests.length === 1
        ? { prompt_tokens: 42, completion_tokens: 18, total_tokens: 60 }
        : null;
      if (stream) {
        const summary = JSON.stringify({ choices: [], usage });
        return new Response(streamEvent("OK") + `data: ${summary}\n\ndata: [DONE]\n\n`);
      }
      return Response.json({ choices: [{ message: { content: "OK" } }], usage });
    });
    const flags = ["--chat", "--usage"];
    if (stream) flags.push("--stream");
    const output = new PassThrough();
    let transcript = "";
    output.on("data", chunk => { transcript += chunk; });
    await runChat("test-key", parseCli(flags), Readable.from(["Hi\nAgain\nexit\n"]), output);
    assert.deepEqual(requests[0].stream_options, stream ? { include_usage: true } : undefined);
    assert.match(transcript, /AI: OK\nTokens: 42 input · 18 output · 60 total\n/);
    assert.match(transcript, /AI: OK\nToken usage unavailable\n/);
    assert.deepEqual(requests[1].messages[1], { role: "assistant", content: "OK" });
  });
}
