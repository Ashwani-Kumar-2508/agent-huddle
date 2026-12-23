# Contributing

Small pull requests are welcome, and so is a report that something did not work on your computer. Starter tasks are labelled [good first issue](https://github.com/YashasviThakur/agent-huddle/labels/good%20first%20issue).

## Run it

You need Node.js 20 or newer. There is nothing to install.

```bash
git clone https://github.com/YashasviThakur/agent-huddle.git
cd agent-huddle
npm start      # http://localhost:4600
npm test
```

You do not need any AI account to work on the app. Connect the **Demo** agent, or call the debate code directly as `test/huddle.test.mjs` does.

## Add or fix an agent

Each agent is one entry in `AGENTS` in [lib/agents.mjs](lib/agents.mjs). The chat screen picks up a new entry by itself.

| Field | What it is |
|---|---|
| `name`, `color` | shown in the chat |
| `bins`, `dirs()` | program names, and folders to search besides `PATH` |
| `install`, `login` | the commands shown to users |
| `efforts`, `models(bin)` | choices for the drop-down lists |
| `args({ model, effort, lean, repo, prompt, promptFile })` | the command-line arguments |
| `promptAsArg`, `promptAsFile` | set one if the program does not read the prompt from standard input |
| `parse(out, prompt)` | returns `{ text, usage: { input, output, estimated } }`, or throws the agent's error |

For a new agent:

- It must run without editing files or running commands that change anything. Say in the pull request which flags make sure of that.
- Check the flags against the program's own `--help` or its documentation, and say whether you ran it for real.
- Add a `parse` case to the tests using output you captured, with personal paths and tokens removed.

## Rules

- No runtime dependencies.
- Text from agents goes into the page as text, never as HTML.
- The server stays on `127.0.0.1` and keeps its `Host`, `Origin` and content type checks.
- Anything typed by a user that reaches a command line must be checked first (see `SAFE_MODEL`).
- A change in behaviour comes with a test.

## Pull requests

1. Fork the repository and make a branch.
2. Keep one change per pull request.
3. Run `npm test`. GitHub runs it again on Windows, macOS and Linux.
4. Say what you changed, and how you checked it. For screen changes, add a screenshot.

Do not paste API keys, tokens or private code into issues or pull requests.
