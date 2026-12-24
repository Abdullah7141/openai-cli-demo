import { pathToFileURL } from "node:url";

export async function askOpenAI(prompt, apiKey) {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      max_completion_tokens: 1024,
      messages: [{ role: "user", content: prompt }],
    }),
    signal: AbortSignal.timeout(60_000),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error?.message ?? `HTTP ${response.status}`);
  }

  const reply = data.choices?.[0]?.message?.content;
  if (!reply?.trim()) throw new Error("The API returned no text.");
  return reply;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const prompt = process.argv.slice(2).join(" ").trim();
  const apiKey = process.env.OPENAI_API_KEY?.trim();

  try {
    if (!prompt) throw new Error('Usage: node chatgpt.mjs "your question"');
    if (!apiKey) throw new Error("Set OPENAI_API_KEY before running this script.");
    console.log(await askOpenAI(prompt, apiKey));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
