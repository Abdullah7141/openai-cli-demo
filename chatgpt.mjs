import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { calculate, calculator } from "./calculator.mjs";
import { createAgent, saveReport } from "./agent.mjs";

const usage = `Usage: node chatgpt.mjs ("question" | --chat) [options]
       node chatgpt.mjs --agent [--file data.csv] ["question"] [--report result.md]
       node chatgpt.mjs --demo [--report result.md]
Options: --calculator --system "instructions" --stream --usage --model ID --tokens N`;

export function parseCli(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      chat: { type: "boolean" },
      agent: { type: "boolean" },
      file: { type: "string" },
      report: { type: "string" },
      demo: { type: "boolean" },
      calculator: { type: "boolean" },
      stream: { type: "boolean" },
      usage: { type: "boolean" },
      system: { type: "string" },
      model: { type: "string" },
      tokens: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return { help: true };

  const prompt = positionals.join(" ").trim();
  if (values.demo) {
    if (positionals.length || Object.keys(values).some(key => !["demo", "report"].includes(key))) {
      throw new Error(usage);
    }
    return values;
  }
  if (values.file !== undefined && (!values.agent || !values.file.trim())) {
    throw new Error("Use --agent --file with a file path.");
  }
  if (values.agent && !prompt) values.chat = true;
  if (values.chat ? positionals.length > 0 : !prompt) throw new Error(usage);
  if (values.report !== undefined && (values.chat || !values.report.endsWith(".md"))) {
    throw new Error("Use --report result.md with a single question or /report result.md in chat.");
  }
  if (values.model !== undefined && !/^\S+$/.test(values.model)) {
    throw new Error("--model requires a model ID without spaces.");
  }
  const tokens = values.tokens === undefined ? undefined : Number(values.tokens);
  if (values.tokens !== undefined &&
      (!/^\d+$/.test(values.tokens) || !Number.isSafeInteger(tokens) || tokens < 1)) {
    throw new Error("--tokens requires a positive whole number.");
  }
  const system = values.system?.trim();
  if (system === "") throw new Error("--system requires non-empty instructions.");
  return { ...values, prompt, tokens, system };
}

async function readStream(body, onText) {
  if (!body) throw new Error("The API returned no stream.");
  let pending = "";
  let reply = "";
  let counts;
  let call;
  // A network chunk can split a UTF-8 character or contain several event lines.
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") return { reply, counts, calls: call ? [call] : [] };
      const event = JSON.parse(payload);
      if (event.error) throw new Error(event.error.message ?? "Streaming failed.");
      if (event.usage) counts = event.usage;
      const delta = event.choices?.[0]?.delta;
      for (const part of delta?.tool_calls ?? []) {
        if (part.index !== 0) throw new Error("Expected one tool call at a time.");
        call ??= { function: { name: "", arguments: "" } };
        if (part.id) call.id = part.id;
        if (part.type) call.type = part.type;
        call.function.name += part.function?.name ?? "";
        call.function.arguments += part.function?.arguments ?? "";
      }
      const text = delta?.content;
      if (text) {
        reply += text;
        onText?.(text);
      }
    }
  }
  throw new Error("The stream ended before the reply was complete.");
}

export async function askOpenAI(prompt, apiKey, options = {}, history = [], onText) {
  const { reply } = await requestCompletion(prompt, apiKey, options, history, onText);
  return reply;
}

async function requestCompletion(prompt, apiKey, options, history, onText) {
  const messages = [...history, { role: "user", content: prompt }];
  const agent = options.agent ? options.session ?? await createAgent(options.file) : null;
  const system = [agent?.instructions, options.system].filter(Boolean).join("\n");
  if (system) messages.unshift({ role: "system", content: system });
  const tools = agent?.tools ?? (options.calculator ? [calculator] : undefined);
  const usageReports = [];
  const limit = agent ? 8 : 4;
  for (let round = 0; round <= limit; round++) {
    const { reply, counts, calls } = await sendRequest(messages, apiKey, options, onText, tools);
    usageReports.push(counts);
    if (!calls.length) {
      if (!reply?.trim()) throw new Error("The API returned no text.");
      return { reply, usageReports };
    }
    if (!tools || calls.length !== 1) throw new Error("Unexpected tool request.");
    if (round === limit) throw new Error(`Reached the limit of ${limit} tool calls per question.`);
    const result = agent ? agent.execute(calls[0]) : calculate(calls[0]);
    messages.push({ role: "assistant", content: reply || null, tool_calls: calls }, result);
    if (reply && options.stream) onText?.("\n");
  }
}

async function sendRequest(messages, apiKey, options, onText, tools) {
  const { model = "gpt-4o-mini", tokens = 1024 } = options;
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      tools,
      parallel_tool_calls: tools ? false : undefined,
      stream: options.stream,
      stream_options: options.stream && options.usage ? { include_usage: true } : undefined,
      max_completion_tokens: tokens,
      messages,
    }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error?.message ?? `HTTP ${response.status}`);
  }

  if (options.stream) return readStream(response.body, onText);
  const data = await response.json();
  const message = data.choices?.[0]?.message;
  return { reply: message?.content, counts: data.usage, calls: message?.tool_calls ?? [] };
}

function formatUsage(counts) {
  const { prompt_tokens: input, completion_tokens: output, total_tokens: total } = counts ?? {};
  if (![input, output, total].every(Number.isSafeInteger)) return "Token usage unavailable";
  return `Tokens: ${input} input · ${output} output · ${total} total`;
}

async function printReply(prompt, apiKey, options, history, output) {
  let started = false;
  function writeText(text) {
    if (!started && options.chat) output.write("AI: ");
    started = true;
    output.write(text);
  }
  try {
    const { reply, usageReports } = await requestCompletion(prompt, apiKey, options, history, writeText);
    if (!options.stream) writeText(reply);
    if (options.usage) {
      for (const counts of usageReports) output.write(`\n${formatUsage(counts)}`);
    }
    return reply;
  } finally {
    if (started) output.write("\n");
  }
}

async function saveHistory(directory, path, history) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = join(directory, `${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(history, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function loadHistory(path) {
  const messages = JSON.parse(await readFile(path, "utf8"));
  if (!Array.isArray(messages) || messages.length % 2 !== 0) {
    throw new Error("Expected a list of complete chat exchanges.");
  }
  return messages.map((message, index) => {
    const role = index % 2 === 0 ? "user" : "assistant";
    if (message?.role !== role || typeof message.content !== "string" || !message.content.trim()) {
      throw new Error(`Invalid ${role} message at position ${index + 1}.`);
    }
    return { role, content: message.content };
  });
}

export async function runChat(apiKey, options, input = process.stdin, output = process.stdout) {
  if (options.agent) options = { ...options, session: await createAgent(options.file) };
  const lines = createInterface({ input, output, prompt: "You: " });
  const directory = options.historyDir ?? ".chat-history";
  let history = [];
  output.write("OpenAI CLI · /save [name] · /load [name] · /report file.md · /clear · exit\n");
  lines.prompt();
  for await (const line of lines) {
    const prompt = line.trim();
    if (prompt.toLowerCase() === "exit") break;
    const command = prompt.match(/^\/(save|load|report)(?:\s+(.*))?$/);
    try {
      if (prompt === "/clear") {
        history = [];
        output.write("Conversation cleared.\n");
      } else if (command?.[1] === "report") {
        const path = command[2] ?? "report.md";
        await saveReport(path, history.at(-1)?.content);
        output.write(`Saved ${path}\n`);
      } else if (command) {
        const name = command[2] ?? "default";
        if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
          throw new Error("Use letters, numbers, hyphens or underscores for the chat name.");
        }
        const path = join(directory, `${name}.json`);
        if (command[1] === "save") {
          await saveHistory(directory, path, history);
          output.write(`Saved ${path}\n`);
        } else {
          history = await loadHistory(path);
          output.write(`Loaded ${history.length / 2} exchanges from ${path}\n`);
        }
      } else if (prompt) {
        const reply = await printReply(prompt, apiKey, options, history, output);
        history.push({ role: "user", content: prompt }, { role: "assistant", content: reply });
      }
    } catch (error) {
      output.write(`Error: ${error.message}\n`);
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
    } else if (options.demo) {
      const { demo } = await import("./demo.mjs");
      const reply = await demo();
      console.log(reply);
      if (options.report) await saveReport(options.report, reply);
    } else {
      const apiKey = process.env.OPENAI_API_KEY?.trim();
      if (!apiKey) throw new Error("Set OPENAI_API_KEY before running this script.");
      if (options.chat) {
        await runChat(apiKey, options);
      } else {
        const reply = await printReply(options.prompt, apiKey, options, [], process.stdout);
        if (options.report) await saveReport(options.report, reply);
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
