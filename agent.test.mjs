import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createAgent, saveReport } from "./agent.mjs";
import { parseCli, runChat } from "./chatgpt.mjs";
import { demo } from "./demo.mjs";

const sample = name => fileURLToPath(new URL(name, import.meta.url));

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "agent-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function call(name, args) {
  return { id: name, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

test("the offline demo calculates growth and product totals", async () => {
  const report = await demo();
  assert.match(report, /50\.0%/);
  assert.match(report, /Coffee \(\$2820 total\)/);
});

test("agent combines CSV summaries and arithmetic, then exports only the answer", async t => {
  const report = join(await tempDir(t), "summary.md");
  const calls = [
    call("summarize_csv", { column: "revenue", groupBy: "month" }),
    call("calculate", { operation: "divide", a: 1800, b: 1200 }),
  ];
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    requests.push(JSON.parse(request.body));
    const next = calls.shift();
    const message = next ? { tool_calls: [next] } : { content: "# Growth\n50%" };
    return Response.json({ choices: [{ message }] });
  });
  const options = parseCli(["--agent", "--file", sample("sales.csv")]);
  await runChat("test", options, Readable.from([`Find growth\n/report ${report}\nexit\n`]), new PassThrough());
  assert.equal(requests.length, 3);
  assert.deepEqual(JSON.parse(requests[1].messages.at(-1).content).map(row => row.sum), [1200, 1500, 1800]);
  assert.equal(requests[2].messages.at(-1).content, "1.5");
  assert.equal(await readFile(report, "utf8"), "# Growth\n50%\n");
  await assert.rejects(saveReport(report, "overwrite"), { code: "EEXIST" });
});

test("file tool reads only the selected snapshot and handles quoted commas", async () => {
  const agent = await createAgent(sample("inventory.csv"));
  const page = agent.execute(call("read_file", { offset: 0 }));
  assert.match(JSON.parse(page.content).text, /Cable, USB-C/);
  const result = agent.execute(call("summarize_csv", { column: "units", groupBy: "category" }));
  assert.deepEqual(JSON.parse(result.content).map(row => row.sum), [96, 20]);
  assert.throws(() => agent.execute(call("read_file", { offset: -1 })), /offset/);
  assert.throws(() => agent.execute(call("write_file", {})), /unavailable/);
  const empty = await createAgent();
  assert.throws(() => empty.execute(call("read_file", { offset: 0 })), /unavailable/);
});

test("reject malformed files and ambiguous CLI options", async t => {
  const path = join(await tempDir(t), "bad.csv");
  for (const csv of ["a,a\n1,2", "a,b\n1", 'a,b\n1,"oops']) {
    await writeFile(path, csv);
    await assert.rejects(createAgent(path), /CSV/);
  }
  assert.throws(() => parseCli(["--file", "sales.csv", "Hi"]), /--agent/);
  assert.throws(() => parseCli(["--demo", "--agent"]), /Usage/);
  await assert.rejects(saveReport("answer.txt", "hi"), /\.md/);
});
