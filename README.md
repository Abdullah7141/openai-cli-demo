# OpenAI CLI Demo

Ask a single question or start an interactive terminal chat using Node.js and the OpenAI Chat Completions API. The script uses built-in `fetch` and requires no npm packages.

### Example session

```console
$ node chatgpt.mjs "What does API stand for?"
Application Programming Interface.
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

## How the request works

This diagram shows what happens when you ask a single question. In interactive chat, you can retry after an API error.

```mermaid
flowchart TD
    A["👤 You type a question in the terminal"]
    B["⚙️ Node.js checks your question and API key"]
    C["📤 Node.js sends your question to OpenAI"]
    D["🤖 OpenAI processes your question"]
    E{"Was the request successful?"}
    F["✅ OpenAI returns an answer"]
    G["💬 The terminal displays the answer"]
    H["❌ OpenAI returns an error"]
    I["⚠️ The CLI displays the error and exits with code 1"]

    A --> B --> C --> D --> E
    E -->|Yes| F --> G
    E -->|No| H --> I

    style F fill:#166534,color:#fff
    style G fill:#166534,color:#fff
    style H fill:#991b1b,color:#fff
    style I fill:#991b1b,color:#fff
```

The script reads `OPENAI_API_KEY` from the environment and sends it in the `Authorization` header. The JSON body specifies the model, the maximum number of completion tokens, and your question.

```json
{
  "model": "gpt-4o-mini",
  "max_completion_tokens": 1024,
  "messages": [
    { "role": "user", "content": "What does API stand for?" }
  ]
}
```

The answer can be shorter than 1,024 tokens. The script extracts `choices[0].message.content` from the response and prints it. Each run starts a fresh conversation.

## Try it locally

Use Node.js 22 or newer. From this directory, run the offline tests first. They simulate the API and require no key.

```sh
node --test chatgpt.test.mjs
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
