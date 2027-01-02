# Everything in Patchling Code

[Back to the README](../README.md)

Open a folder and say what you want. It reads the project, makes changes, runs commands and tests, and shows each step.

**You choose how much it may do**, and can switch at any time:

| Mode | What it does |
|---|---|
| **Ask First** | Shows every change and command, and waits for your yes |
| **Allow Changes** | Changes files by itself, asks before commands |
| **Plan Only** | Looks around and writes a plan. Nothing changes until you agree |
| **Work Alone** | Does the whole job without asking you anything. New chats start with this |

**You are not asked about every detail**, because the sandbox already limits what a command can do. **Work Alone never stops to ask**, and has no limit to its steps. It stops when it is done, when you stop it, or when it goes round in circles. It deletes files, goes online, installs, opens windows and picks between options by itself. Undo brings back text files it deleted, but not pictures, very large files or files git ignores. Being online also means it can send what is in the project folder, so use **Ask First** for a project with secrets in it. Two things stay as they are. What a project from someone else wants to run outside the sandbox stays off until you allow it in another mode. And if you let it use your other apps, it still asks before it sends, buys or deletes something in them.

**It installs what a project needs.** Before the first step it checks which packages from `package.json`, `requirements.txt` or `pyproject.toml` are missing, and the same for Rust, Go, Ruby and PHP projects. It tells the model how to install them. Python packages go into a `.venv` inside the project, never into your Mac. A program such as `ffmpeg` it can install with Homebrew. That is the one thing that runs outside the sandbox, so you are asked every time, unless it works alone. When a command fails because something is not installed, the model hears what is missing and what to do.

**It is built for small models.** It gives the model a map of the project's most used functions, accepts edits that are nearly right instead of failing on a blank line, checks that a changed file can still be read as code, and does not count a job as done while one cannot.

**It is contained.** Commands run in a macOS sandbox: they can only write in the project folder, cannot read the rest of your home folder, and have no internet unless you allow it or let it work alone. A program that opens a window, such as a game, runs in the same sandbox. A rule such as `Read(.env)` hides a file from the model completely. Before it starts, Patchling Code keeps a snapshot, so **Undo** and **Go Back** also cover what commands changed.

**It works with git and GitHub.** Press **Git** above a chat to see what changed, commit, switch or merge branches, push and pull, and open a pull request with its checks. **Open from GitHub** downloads one of your repositories, and **New Project** starts one from nothing, with its own repository if you like. **Connect to GitHub** puts a project in a new repository in one step, or links it to one you have, empty or not. New repositories are private unless you choose otherwise. Before a project first goes online this way, it looks for files that are too large and for what looks like passwords or keys. You sign in on GitHub's own page, and `gh` keeps the sign-in in your keychain. Any other git server works too, with an https or ssh address, except for pull requests. For GitHub Enterprise, type `/github login git.company.com`.

You can also ask for it in the chat: "commit this and open a pull request". The model never sees your sign-in and cannot choose where the code goes. It is asked about each push and pull request. **Working alone** it does not ask, but it only pushes when your own message says so, never to the main branch, except as the very first push to an empty repository, and it merges no pull requests. It never pushes by force. Files that often hold secrets, such as `.env`, stay out of a commit unless you pick them. The checks a project runs before a commit run in the sandbox. Its checks before a push do not run. The internet block covers all of this.

**It can use your other apps**, if you switch that on in Settings. It clicks, types and picks menus in an app you allow, while you keep working and your pointer stays yours. It asks before it uses an app, unless it works alone, and every time before it sends, buys or deletes something. A bar on screen shows when it happens, with a Stop button. It never uses Terminal, Finder, System Settings, developer tools, password apps or finance apps, and never fills in passwords. It reads the names of what a window shows instead of pictures, so a small model without eyes can do it. Games and other windows that describe nothing to macOS do not work.

**It tests its own work.** After changing code it compiles it, runs it or runs its tests, and reads what comes back. If it forgets, the app sends it back to do so. With Google Chrome installed it also opens the web pages it makes and uses them.

**It has a browser of its own**, when Google Chrome is installed. It opens the pages you are building and real websites, clicks, types and presses keys, and reads the text and errors that come back. The browser has an empty profile without your sign-ins, shows no window, and cannot change your files. A website is asked about first, unless it works alone. The browser never opens anything on your home or company network, and **Block internet access** shuts it off too.

**It gets to know each model.** Models differ in how they mark their thoughts and call their tools. So a new model gets two small jobs right after its download, or before its first chat, and the app remembers what works. `/setup` does it again.

**Helper models** can make a model write faster. A helper is a tiny model that guesses the next few words, and your model checks them, so the answers stay as good. Under Models, press **Find Helpers for My Models**. After the download the app measures the speed with and without it, tries how many words are best guessed at once, and only uses it when it helps. This works for GGUF models, in both apps.

**Models bigger than your memory.** Some new models, such as Qwen4, carry a huge lookup table as a file of its own. Patchling leaves that table on the SSD and loads only the rest: a 28.8 GB Qwen4 35B download takes about 17 GB of memory.

**It can look at pictures** once you pick a vision model under Models. Paste a photo or a screenshot into the message box with Command-V, and it is looked at before the answer starts. Your coding model asks a question about a picture in the project, or about the window of a program it started. The vision model takes its place in memory for a moment, answers in words, and your coding model carries on. So the two never need room at the same time. If your coding model can see by itself, pick that one and nothing is swapped. Small vision models read text and layout well, but get counts and exact places wrong, so their answers are treated as hints.

**You can test your models on your own Mac**, under Models. Each coding model gets 6 small projects: a bug to fix, a cause to find across files, failing tests, a feature, a new file and a rename. It works on them with the same tools as in a chat, and a hidden check decides whether each one is solved. Each vision model answers 12 questions about pictures with known answers. You see the score, what was missed, the time and the memory it took. Nothing is sent anywhere. It is a short test, so one point more or less says little.

**Long chats shrink by themselves**, because a small Mac leaves little room for them. When a chat is nearly full, results that a newer one replaced go first, then the oldest ones, down to one line that says what was there. Of a command, the errors and the ending stay. Only when that is not enough does the model write notes: the goal, what is done, what it found and what comes next. Later notes update the earlier ones instead of starting over. The app adds what it knows for certain: what you said, the files that changed, and how the last commands ended. The newest steps stay word for word.

**What you may know from Claude Code** works here too: 38 commands such as `/plan`, `/review`, `/compact`, `/rewind` and `/loop`, `@file` and `!command`, to-do lists, helper agents, background commands, web search, MCP servers, hooks, skills, permission rules, and `AGENTS.md` or `CLAUDE.md` instructions. It reads the same `.claude` folder.

**It has accessories**: programs by others that you can add on the **Accessories** page. The first one is [OpenClaw](https://openclaw.ai), an assistant that does tasks by itself and that you talk to in your browser. Nothing is downloaded or started until you choose it. It thinks with the model you picked in Patchling Code, so no cloud account is needed. It runs in the sandbox: it can only change its own folder, cannot read your projects or the rest of your home folder, and has no internet unless you switch that on. Your own chats go first when both want the model. It takes about 1 GB of disk space and up to 2 GB of memory while it runs, besides the model. Two others give your chats more tools, in the same kind of sandbox. **Context7** looks up current documentation of libraries: the question your model writes goes to Context7 and is stored there, your files do not. **Playwright** tests web pages in Google Chrome. It opens only pages on this Mac, unless you let it use the internet, and never anything on your home or company network. Both are off while the internet is blocked.

**In the terminal**, after `npm link` in this folder:

```bash
patchling-code "why does the login test fail?"
```

```bash
git diff | patchling-code -p "write a commit message"
```

**Not included:** anything that runs on Anthropic's servers (such as cloud sessions), the plugin marketplace, and MCP servers that need a sign-in. There is no virtual machine around it either: a Linux one could not run Swift or Xcode, and would take gigabytes of memory from the model.

Both apps can be open together. They share downloaded models and take turns, so only one model is in memory at a time.
