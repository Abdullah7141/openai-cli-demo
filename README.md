# OpenAI CLI Demo

A Node.js terminal agent for asking questions, analyzing local files and saving Markdown reports. It uses the OpenAI Chat Completions API and built-in Node.js modules.

## Run the offline demo

Use Node.js 22 or newer. The demo follows a fixed sequence of local calculations on [sales.csv](sales.csv). It runs without an API key or npm install.

```sh
git clone https://github.com/Abdullah7141/openai-cli-demo.git
cd openai-cli-demo
node chatgpt.mjs --demo
```

![Terminal demo showing monthly revenue, 50% growth and the leading product](demo.gif)

Add `--report overview.md` to write the same output to a new file.

## Connect to OpenAI

Use Node.js 22 or newer. From this directory, run the offline tests first. They simulate the API and require no key.

```sh
node --test
```

For a live request, [create an OpenAI API key](https://platform.openai.com/api-keys). API usage is billed separately from ChatGPT subscriptions.

In macOS Terminal using zsh, run the following command and paste your key at the hidden prompt.

```zsh
read -rs "OPENAI_API_KEY?OpenAI API key: "
```

Then export the key for this terminal session and ask a question.

```zsh
export OPENAI_API_KEY
node chatgpt.mjs "What does API stand for?"
```

Run `unset OPENAI_API_KEY` when you're finished. Keep the key out of source files and commits.

[OpenAI API quickstart](https://developers.openai.com/api/docs/quickstart) · [GPT-4o mini model details](https://developers.openai.com/api/docs/models/gpt-4o-mini)

## Analyze a file

Give the agent a question and a file. For example, compare revenue by month and save the answer.

```sh
node chatgpt.mjs --agent --file sales.csv --report sales-report.md \
  "Summarize monthly revenue, show the growth calculation and rank products."
```

For a conversation, omit the question. Try the [inventory sample](inventory.csv) with streaming and token counts.

```sh
node chatgpt.mjs --agent --file inventory.csv --stream --usage
```

```text
You: How many units are in each category?
You: What percentage of the total is stationery? Show your math.
You: /report inventory-summary.md
You: exit
```

`/report` saves the last answer. Choose a fresh .md filename each time. The CLI writes only to the report path you provide and refuses to overwrite existing files. Use `/save` to preserve the full conversation.

### How the agent works

```mermaid
flowchart LR
    A[Question and optional file] --> B[Node.js CLI]
    B --> C[OpenAI model]
    C -->|Tool call| D{Local tool}
    D --> E[Read selected text]
    D --> F[Group CSV rows]
    D --> G[Calculate]
    E --> B
    F --> B
    G --> B
    C -->|Final answer| H[Terminal]
    H -->|User requests export| I[Markdown report]
```

The model can choose up to eight tool calls per question. Each result goes back to OpenAI before the next step. Use `--usage` to see each request's token counts.

| Tool | Scope |
| --- | --- |
| File reader | One UTF-8 .txt, .md or .csv file up to 512 KiB, read in chunks of 4,000 characters |
| CSV analysis | Count, sum and mean for a numeric column, optionally grouped by up to 100 distinct values |
| Calculator | Addition, subtraction, multiplication and division |

CSV files need unique column names, consistent row widths and numeric values without blanks for aggregation. The agent reads a snapshot at startup. Restart to pick up file edits.

**Data sharing.** File metadata, requested excerpts, calculation results and conversation context can be sent to OpenAI. Choose files you are comfortable sharing. The model cannot select another file path. Saved chats contain questions and final answers. To resume analysis, select the file again and use `/load`.

## Single questions

```sh
node chatgpt.mjs "What does API stand for?"
node chatgpt.mjs --help
```

## Ask the model to use a calculator

```sh
node chatgpt.mjs "Use the calculator to find 18% of 2450" --calculator --usage
node chatgpt.mjs --chat --calculator --stream
```

With `--calculator`, the model can request addition, subtraction, multiplication or division. Node.js runs the calculation locally and sends the result back to the model for the final answer. The calculator uses JavaScript numbers, so decimal rounding can occur.

The model decides when to use the tool. Each calculation adds one API request, up to four calculations per question. Use `--usage` to see a token report for each request. Saved chats include the question and final answer only.

## Set a custom system prompt

Use `--system` to give the assistant a role or specify how it should answer.

```sh
node chatgpt.mjs "What is a closure?" --system "Explain with one short JavaScript example."
node chatgpt.mjs --chat --stream --system "Act as an interview coach. Ask one question at a time."
```

The CLI sends these instructions before the conversation on every request. They stay active after `/clear` and `/load`. Saved JSON contains only questions and answers, so pass `--system` again when starting a new session.

## Check token usage

Add `--usage` to display the API's token counts after each reply.

```sh
node chatgpt.mjs "What is an API?" --usage
node chatgpt.mjs --chat --stream --usage
```

Example output for one request:

```text
Tokens: 42 input · 18 output · 60 total
```

Input includes the system prompt and any chat history sent with that request. The counts cover one request at a time and stay out of saved chats. If the API omits the counts, the CLI prints `Token usage unavailable`.

## Stream replies

Add `--stream` to see text as it arrives. Use it with a single question or throughout a chat.

```sh
node chatgpt.mjs "Explain recursion with an example" --stream
node chatgpt.mjs --chat --stream --tokens 200
```

With streaming enabled, the CLI reads text from each event and prints it immediately. If the connection drops, any partial answer stays visible but the failed exchange is excluded from chat history. Without the flag, the CLI prints the full reply at once.

## Interactive chat

After setting `OPENAI_API_KEY`, start a session with the same model and token options available for single questions.

```sh
node chatgpt.mjs --chat --tokens 200
```

At the `You:` prompt, type a question and press Enter. Try a follow-up that refers to the first answer.

```text
You: What is the capital of Japan?
AI: Tokyo.
You: Which island is it on?
AI: Honshu.
You: /clear
Conversation cleared.
```

Each follow-up sends the previous successful questions and answers to OpenAI along with your new question. Longer conversations use more input tokens. If a request fails, you can retry without adding the failed turn to history.

Type `/clear` to start fresh with the same settings. Type `exit` or press Ctrl+D to quit.

## Save and resume a chat

While using `--chat`, type `/save study` to save the conversation. Start a new session from the same directory and type `/load study` to continue. Both commands work with streaming enabled.

```text
You: /load study
Loaded 2 exchanges from .chat-history/study.json
You: Can you turn those examples into a quiz?
```

Use letters, numbers, underscores or hyphens for names. Omit the name to use `default.json`. Saving again replaces that file. Loading replaces the current conversation after validation. The next question sends the restored messages to OpenAI.

The CLI saves only when you ask. It writes questions and answers as plain JSON in `.chat-history/`, which this repository ignores. The API key and CLI settings are excluded. Clearing or exiting leaves saved files on disk.

## Choose the model and token limit

```sh
node chatgpt.mjs "Explain AI" --model gpt-4o-mini --tokens 200
```

Both flags are optional. Use either one on its own or combine them.

| Flag | Default | What it controls |
| --- | --- | --- |
| `--model` | `gpt-4o-mini` | The Chat Completions model ID to send with the request |
| `--tokens` | `1024` | Maximum completion tokens, given as a positive whole number |

Run `node chatgpt.mjs --help` for the command syntax. To ask about a flag literally, put the question after `--`, as in `node chatgpt.mjs -- "--tokens means what?"`.

## Tests and license

Run `node --test` to test the CLI offline. GitHub Actions runs the tests and exports the demo report on Node.js 22 and 24.

[MIT License](LICENSE)
