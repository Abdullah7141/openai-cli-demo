# OpenAI CLI Demo

Ask a single question or start an interactive terminal chat using Node.js and the OpenAI Chat Completions API. The script uses built-in `fetch` and requires no npm packages.

### Example session

```console
$ node chatgpt.mjs "What does API stand for?"
Application Programming Interface.
```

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

Type `/clear` to start fresh with the same settings. Type `exit` or press Ctrl+D to quit. The CLI keeps history in memory only for the current session.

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

```mermaid
sequenceDiagram
    participant T as Terminal
    participant N as Node.js
    participant A as OpenAI API
    T->>N: Question
    N->>N: Check prompt and API key
    N->>A: POST /v1/chat/completions
    alt Success
        A-->>N: JSON with assistant message
        N-->>T: Print the answer
    else API error
        A-->>N: HTTP error and message
        N-->>T: Show the error and exit with code 1
    end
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
