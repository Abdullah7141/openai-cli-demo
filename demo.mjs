import { fileURLToPath } from "node:url";
import { createAgent } from "./agent.mjs";

// Fixed steps make the sample reproducible without an API key.
export async function demo() {
  const agent = await createAgent(fileURLToPath(new URL("./sales.csv", import.meta.url)));
  function run(name, args) {
    const result = agent.execute({ id: "demo", type: "function",
      function: { name, arguments: JSON.stringify(args) } });
    return JSON.parse(result.content);
  }
  const months = run("summarize_csv", { column: "revenue", groupBy: "month" });
  const products = run("summarize_csv", { column: "revenue", groupBy: "product" });
  const top = products.sort((a, b) => b.sum - a.sum)[0];
  const ratio = run("calculate", { operation: "divide", a: months.at(-1).sum, b: months[0].sum });
  const growth = ((ratio - 1) * 100).toFixed(1);
  const rows = months.map(item => `| ${item.group} | $${item.sum} |`);
  return [
    "# Sales overview", "",
    "| Month | Revenue |", "| --- | ---: |", ...rows, "",
    `Revenue grew ${growth}% from January to March.`,
    `Top product: ${top.group} ($${top.sum} total).`, "",
    "Source: sales.csv · Offline demo",
  ].join("\n");
}
