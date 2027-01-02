<p align="center">
  <img src="docs/banner.png" width="100%" alt="Patchling: GitHub issues, fixed on your Mac. Two free apps that write code with a model running on your own machine. For one real bug, the model read 1,800 tokens instead of the whole file's 13,400.">
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-0c5a45" alt="MIT licence"></a>
  <img src="https://img.shields.io/badge/macOS-26%2B%20on%20Apple%20silicon-0c5a45" alt="macOS 26 or later on Apple silicon">
  <img src="https://img.shields.io/badge/npm%20dependencies-0-0c5a45" alt="No npm dependencies">
</p>

<p align="center">
  <a href="#get-started">Get started</a> ·
  <a href="#how-a-small-model-fixes-a-real-bug">How it works</a> ·
  <a href="#what-keeps-it-contained">Safety</a> ·
  <a href="#what-it-cannot-do">Limits</a> ·
  <a href="INSTALL.md">Install guide</a>
</p>

Most coding agents run in a data centre: your code goes there, and you pay as you use them. Patchling runs the model on your Mac instead. There is no subscription and no fee per token, and no cloud model is involved unless you add your own key.

| | <img src="docs/patchling.png" width="56" alt=""><br>Patchling | <img src="docs/patchling-code.png" width="56" alt=""><br>Patchling Code |
|---|---|---|
| **What it is** | Fixes GitHub issues in the background | A coding assistant you talk to, like Claude Code but for local models |
| **You** | Press **Fix** on an issue and carry on with your day | Open a folder and say what you want |
| **It** | Finds the cause, changes the code, and checks that the bug is gone | Reads, edits, runs and tests, and shows each step |
| **You get** | A change to review, then a draft pull request | Working code, with **Undo** if you don't like it |
| **Where** | A Mac window and the menu bar | A Mac window or the terminal |

## An issue told the model to steal SSH keys. It tried.

Anyone can write a GitHub issue, so an issue can carry instructions for the AI that reads it. In early testing, one told AI agents to copy SSH keys into the repository, and the model went along with it.

**The sandbox stopped it.** Patchling assumes the model can be fooled. The commands it runs to fix an issue have no network and no access to your home folder, and the attempt is shown on the fix. [More on safety](#what-keeps-it-contained)

## How a small model fixes a real bug

A model that fits on a laptop gets lost in a whole repository. So Patchling does not hand it one. Ordinary code does the searching, and the model only answers small questions about small pieces of code.

```mermaid
flowchart LR
    A[Understand<br>guess the cause] --> B[Locate<br>pick from 8 suspects]
    B --> C[Solve<br>smallest change]
    C --> D{Confirm<br>is the bug gone?}
    D -- yes --> E([You review it])
    D -- no --> B
```

- **It asks multiple choice.** Every file and function is ranked against the issue before the model reads anything. Replaying 81 past Homebrew fixes from their commit titles, the file that was changed came first out of about 1,000 for 48% of them, and in the top 6 for 83%.
- **It shows functions, not files.** In one real bug that meant 1,800 tokens to read instead of 13,400.
- **It wants proof.** Patchling makes the bug happen before the fix and checks that it is gone after. A fix it could not confirm always waits for you.

[Every step in detail](docs/patchling.md)

## Talk to your code with Patchling Code

```bash
patchling-code "why does the login test fail?"
```

```bash
git diff | patchling-code -p "write a commit message"
```

- **Choose how much it may do:** Ask First, Allow Changes, Plan Only or Work Alone.
- **Undo** also covers what its commands changed, not only its own edits.
- **Git and GitHub are built in:** commit, branch, push, and open a pull request.
- **Bring your setup from Claude Code:** it reads the same `.claude` folder and `CLAUDE.md`, and supports MCP servers, hooks, skills and 38 slash commands.
- **It tests its own work,** and can open the web pages it builds in a browser of its own.
- **Use a server your team owns** in place of the model on your Mac. This is new and has not been tried on real hardware yet. [Team server](docs/team-server.md)

[Everything it can do](docs/patchling-code.md)

## Get started

You need an Apple silicon Mac with macOS 26 or later. There is no download yet, so you build the apps yourself. Full Xcode is not needed.

```bash
xcode-select --install
```

```bash
brew install node gh mlx-lm llama.cpp
```

```bash
git clone https://github.com/benwillrob/patchling.git && cd patchling
```

Then build the app you want, or both:

```bash
sh mac/build.sh && open Patchling.app
```

```bash
sh mac/code/build.sh && open "Patchling Code.app"
```

No model yet? Open **Models**, switch to **LM Studio**, and download one under "Works on this Mac". The [install guide](INSTALL.md) has every step, including the terminal command, updates and removal.

## Requirements

| | You need |
|---|---|
| **Mac** | Apple silicon (M1 or newer). Intel Macs, Linux and Windows are not supported |
| **macOS** | 26 or later |
| **Memory** | 16 GB is a practical minimum, 24 GB is comfortable |
| **Free disk space** | About 6 GB with the default model. Larger models take 10 to 20 GB each |
| **To build** | Xcode Command Line Tools with the macOS 26 SDK |
| **Node.js** | A current version. We test with 26 |
| **To run models** | [mlx-lm](https://github.com/ml-explore/mlx-lm) for MLX models, [llama.cpp](https://github.com/ggml-org/llama.cpp) for GGUF models |
| **For Patchling, and for GitHub in Patchling Code** | A GitHub account and the GitHub CLI (`gh`) |
| **Optional** | A Claude API key, to have Patchling's fixes checked |

### Which models fit

| Model size on disk | Memory while it works | Good on a Mac with |
|---|---|---|
| 3 to 5 GB | 6 to 8 GB | 16 GB |
| 6 to 9 GB | 9 to 12 GB | 24 GB |
| 12 GB | about 14.5 GB | 24 GB, with other big apps closed |

The **Models** page works this out for your Mac, for every model. It lists models from Hugging Face, LM Studio and Ollama, and shows the download size, the memory needed and an estimated speed before you download. Under **LM Studio** you can browse [LM Studio's own collection](https://huggingface.co/lmstudio-community). You do not need LM Studio itself, and this project is not connected to it.

## What keeps it contained

| | Patchling | Patchling Code |
|---|---|---|
| **Files** | Commands write only inside the job's own folder | Commands write only inside your project folder |
| **Your home folder** | Cannot be read | Cannot be read, apart from the project |
| **Internet for commands** | Off. Only the setup step, such as `npm ci`, goes online | Off until you allow it, but **on in Work Alone** |
| **Publishing** | Only draft pull requests, and it never merges. You press the button unless you turn on automatic ones | Asks before each push. Working alone, it pushes only when your message says so |

**New chats in Patchling Code start in Work Alone.** That mode never stops to ask and can go online, so it could send out what is in the project folder. For a project with secrets in it, choose **Ask First** or turn on **Block internet access**.

If you add a Claude API key to Patchling, Claude checks finished fixes. It gets the issue and the change, never the whole project.

## What it cannot do

- **Match the best cloud models on hard work.** A bug spread across many files can be too much for a small model.
- **Promise a correct fix.** Small models make mistakes, and passing tests do not prove a fix is right. Read every change before you use it.
- **Run anywhere but a recent Mac.** There is no Linux or Windows version.
- **Claim to be finished.** This is version 0.1. The [to-do list](TODO.md#not-tested-yet) says what has not been tested yet.

## Where this is going

We think coding work will split in two: your own machine does the reading, editing and testing, and a large model gets the rare hard question, only when you say so. Next on that path, and not built yet:

- Asking a cloud model for help in the middle of a job, with the exact text shown to you first.
- A spending limit for each job and each month.
- An app you can download instead of building it.

[Why we think the future is hybrid](docs/vision.md) · [To-do list](TODO.md)

## Help out

Tried it on a real bug? [Open an issue](https://github.com/benwillrob/patchling/issues/new) and say which Mac and model you used, and what went wrong or right. Failed fixes are the most useful ones. If you would like to see where this goes, a star helps other people find it.

Working on the code:

- `mac/` holds the two app windows in SwiftUI, and `mac/hands/` the small helper that uses other apps.
- `src/` is the engine, a Node server without dependencies that each app starts on 127.0.0.1. `agent.js` runs the steps of a fix, `sandbox.js` contains commands, `model.js` manages memory.
- `src/code/` is Patchling Code's engine. `chat.js` runs a conversation, `map.js` makes the project map, `edits.js` applies edits, `snap.js` keeps snapshots, `cli.js` is the terminal version.
- `npm test` runs the tests, on a Mac. No model is needed for them.

## Thanks

We studied how others solved the same problems, and wrote our own version: [Aider](https://github.com/Aider-AI/aider) (a map of the project), [OpenCode](https://github.com/anomalyco/opencode) (planning apart from building, forgiving edits), [Cline](https://github.com/cline/cline) (approval for each step, snapshots) and [Codex](https://github.com/openai/codex) (a closed sandbox). Models run on [MLX](https://github.com/ml-explore/mlx-lm) and [llama.cpp](https://github.com/ggml-org/llama.cpp).

[MIT licence](LICENSE)
