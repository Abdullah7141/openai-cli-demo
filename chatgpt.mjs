import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const usage = 'Usage: node chatgpt.mjs ("your question" | --chat) [--stream] [--model ID] [--tokens N]';

export function parseCli(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      chat: { type: "boolean" },
      stream: { type: "boolean" },
      model: { type: "string" },
      tokens: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return { help: true };

  const prompt = positionals.join(" ").trim();
  if (values.chat ? positionals.length > 0 : !prompt) throw new Error(usage);
  if (values.model !== undefined && !/^\S+$/.test(values.model)) {
    throw new Error("--model requires a model ID without spaces.");
  }
  const tokens = values.tokens === undefined ? undefined : Number(values.tokens);
  if (values.tokens !== undefined &&
      (!/^\d+$/.test(values.tokens) || !Number.isSafeInteger(tokens) || tokens < 1)) {
    throw new Error("--tokens requires a positive whole number.");
  }
  return { prompt, chat: values.chat, stream: values.stream, model: values.model, tokens };
}

async function readStream(body, onText) {
  if (!body) throw new Error("The API returned no stream.");
  let pending = "";
  let reply = "";
  // A network chunk can split a UTF-8 character or contain several event lines.
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") return reply;
      const event = JSON.parse(payload);
      if (event.error) throw new Error(event.error.message ?? "Streaming failed.");
      const text = event.choices?.[0]?.delta?.content;
      if (text) {
        reply += text;
        onText?.(text);
      }
    }
  }
  throw new Error("The stream ended before the reply was complete.");
}

export async function askOpenAI(prompt, apiKey, options = {}, history = [], onText) {
  const { model = "gpt-4o-mini", tokens = 1024 } = options;
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      stream: options.stream,
      max_completion_tokens: tokens,
      messages: [...history, { role: "user", content: prompt }],
    }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error?.message ?? `HTTP ${response.status}`);
  }

  const reply = options.stream
    ? await readStream(response.body, onText)
    : (await response.json()).choices?.[0]?.message?.content;
  if (!reply?.trim()) throw new Error("The API returned no text.");
  return reply;
}

async function printReply(prompt, apiKey, options, history, output) {
  let started = false;
  function writeText(text) {
    if (!started && options.chat) output.write("AI: ");
    started = true;
    output.write(text);
  }
  try {
    const reply = await askOpenAI(prompt, apiKey, options, history, writeText);
    if (!options.stream) writeText(reply);
    return reply;
  } finally {
    if (started) output.write("\n");
  }
}

export async function runChat(apiKey, options, input = process.stdin, output = process.stdout) {
  const lines = createInterface({ input, output, prompt: "You: " });
  const history = [];
  output.write("OpenAI CLI · Type /clear to reset the conversation or exit to quit.\n");
  lines.prompt();
  for await (const line of lines) {
    const prompt = line.trim();
    if (prompt.toLowerCase() === "exit") break;
    if (prompt === "/clear") {
      history.length = 0;
      output.write("Conversation cleared.\n");
    } else if (prompt) {
      try {
        const reply = await printReply(prompt, apiKey, options, history, output);
        history.push({ role: "user", content: prompt }, { role: "assistant", content: reply });
      } catch (error) {
        output.write(`Error: ${error.message}\n`);
      }
    }
    if (!lines.closed) lines.prompt();
  }
  output.write("Goodbye!\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const options = parseCli(process.argv.slice(2));
    if (options.help) {
      console.log(usage);
    } else {
      const apiKey = process.env.OPENAI_API_KEY?.trim();
      if (!apiKey) throw new Error("Set OPENAI_API_KEY before running this script.");
      if (options.chat) {
        await runChat(apiKey, options);
      } else {
        await printReply(options.prompt, apiKey, options, [], process.stdout);
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
