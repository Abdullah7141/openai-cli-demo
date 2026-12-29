const operations = new Map([
  ["add", (a, b) => a + b],
  ["subtract", (a, b) => a - b],
  ["multiply", (a, b) => a * b],
  ["divide", (a, b) => a / b],
]);

export const calculator = {
  type: "function",
  function: {
    name: "calculate",
    description: "Perform one arithmetic operation on a and b, in that order.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        operation: { type: "string", enum: [...operations.keys()] },
        a: { type: "number" },
        b: { type: "number" },
      },
      required: ["operation", "a", "b"],
      additionalProperties: false,
    },
  },
};

export function calculate(call) {
  if (call?.type !== "function" || call.function?.name !== "calculate" || !call.id) {
    throw new Error("Unexpected calculator tool call.");
  }
  const args = JSON.parse(call.function.arguments);
  const { operation, a, b } = args ?? {};
  if (!operations.has(operation) || !Number.isFinite(a) || !Number.isFinite(b) ||
      Object.keys(args).length !== 3) {
    throw new Error("Invalid calculator arguments.");
  }
  if (operation === "divide" && b === 0) throw new Error("Cannot divide by zero.");
  const result = operations.get(operation)(a, b);
  if (!Number.isFinite(result)) throw new Error("Calculator result is out of range.");
  return { role: "tool", tool_call_id: call.id, content: String(result) };
}
