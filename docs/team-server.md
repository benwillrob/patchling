# A model on the team's own server

Patchling Code can use a model that runs on a server of the company instead of on the Mac. The app, the tools, the sandbox and the chats stay on the developer's Mac. Only what the model has to read (messages, code it looked at, output of commands) goes to the server, over HTTPS, and its answers come back. Patchling as a company is not in between.

    developer's Mac  --HTTPS + key-->  proxy (Caddy)  -->  vLLM on 127.0.0.1:8000

## On each Mac

On the **Models** page, under **Team server**, type the address and the key and press **Connect**. Or in any chat:

    /server https://ai.company.com THE-KEY

It asks the server which model it runs, checks that the model can use tools and whether it can see pictures, and says what is missing. `/server` shows what is in use, `/server off` goes back to the model on this Mac and forgets the key. `/doctor` checks the connection again.

- The address has to be HTTPS. Only `http://localhost` is allowed too, for an SSH tunnel.
- A company's own certificate works when it is in the keychain of the Mac as trusted. This needs Node 22.15 or newer.
- The key is kept in `~/.patchling-code/settings.json`, which only that user can read.

## On the server

An example, not tried on real hardware yet. For Qwen4-35B-A3B, from [vLLM's recipe](https://recipes.vllm.ai/Qwen/Qwen4-35B-A3B). The FP8 version needs about 40 GB of GPU memory for the model alone.

    VLLM_NO_USAGE_STATS=1 vllm serve Qwen/Qwen4-35B-A3B-FP8 --host 127.0.0.1 --port 8000 \
      --trust-remote-code --enable-prefix-caching --max-model-len 131072 \
      --enable-auto-tool-choice --tool-call-parser qwen4 --reasoning-parser qwen4 \
      --api-key "$TEAM_KEY"

- `VLLM_NO_USAGE_STATS=1` matters: vLLM reports anonymous usage data to its makers by default.
- `--api-key` alone is not enough. [vLLM leaves several addresses open without a key](https://docs.vllm.ai/en/latest/usage/security.html), some of which run the model. So it only listens on the server itself, and a proxy lets through the two that Patchling Code uses:

      ai.company.com {
        @app path /v1/models /v1/chat/completions
        handle @app {
          reverse_proxy 127.0.0.1:8000
        }
        respond 404
      }

- Keep the server on the company network or VPN. Then Caddy needs a certificate of the company (`tls cert.pem key.pem`), because a public one cannot be fetched from there.

## Blocking the internet

**Block internet access** on the Models page (or `/internet off`) keeps Patchling Code offline in every mode, Work Alone too: no web pages or searches, no websites in its browser, no internet for commands, no installs, model or helper downloads, no git push, pull or clone, nothing from GitHub, no MCP servers and no use of other apps. MCP servers and other apps are off because they run outside the sandbox, where nothing could keep them offline. The team server still works. A single command that is already running when this is switched on may finish; background commands with internet are stopped.

A company sets it for good with this file, which the app cannot change:

    sudo mkdir -p "/Library/Application Support/Patchling Code"
    echo '{"internet": false, "server": "https://ai.company.com"}' | sudo tee "/Library/Application Support/Patchling Code/policy.json"

- `internet: false` locks the switch. `server` is optional: then no other team server can be used.
- Device management (MDM) can put the same file on every Mac.
- A file with a mistake in it blocks too, and the Models page says so.
- It holds back the app and the model, not a developer: someone with their own terminal can still go online with that.
- Packages have to be installed by the developer, in Terminal.

## Not done yet

- One key for each developer, so that one can be taken back. The example has one key for the whole team.
- A try with a real vLLM server. The tests use a scripted one.
