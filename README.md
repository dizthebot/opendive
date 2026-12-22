<p align="center">
  <a href="https://elreco.github.io/opendive/"><img src="docs/banner.png" width="600" alt="OpenDive — Your desktop, by voice or text."></a>
  <br>
  <a href="https://apps.microsoft.com/detail/9PC95D0GF9H9"><img src="docs/ms-store.svg" width="161" height="44" alt="Get OpenDive from Microsoft Store"></a>
</p>

# OpenDive · AI desktop control by voice or text

OpenDive is a free, open-source desktop agent for **Windows, macOS and Linux**. Ask it to work across the apps you already use. It can read a window, click a control, move between apps and type a reply. Simple commands run locally. For longer tasks, connect ChatGPT through Codex, talk to Gemini Live or run [Ollama and Whisper offline](docs/local.md).

**[Download OpenDive](https://elreco.github.io/opendive/download/)** · [Quick start](#quick-start) · [Français](docs/languages/fr.md) · [74 languages](docs/languages/README.md) · [Changelog](https://github.com/elreco/opendive/releases)

## From Google Sheets to an editable diagram

> “Using the numbers in my Google Sheet, make a flowchart in Excalidraw with Mermaid. Put the counts in the boxes and highlight the biggest drop in red.”

<a href="https://elreco.github.io/opendive/demo/funnel/"><img src="docs/demo/drive.gif" width="800" alt="OpenDive opens Mermaid in Excalidraw, types the stages from Sheets and inserts a flowchart with the largest drop in red."></a>

**[Watch the 40-second recording with sound](https://elreco.github.io/opendive/demo/funnel/)** · [Download MP4](https://elreco.github.io/opendive/demo/funnel.mp4) · [Open the diagram](docs/demo/activation.excalidraw) · [Recording notes](demo/drive/README.md)

In **Drive** mode, GPT-Live 1.2 passes the spoken task to ChatGPT via Codex. Cua Driver clicks and types in Excalidraw. Both sites were open before recording. The input was a live view of sample data in Google Sheets. The result is editable. Recorded on Windows with AI voices, click highlights and shortened pauses. The GIF is sped up. GPT-Live requires a separately billed OpenAI API key.

> **Help build an open-source alternative to OpenAI Skydive.** Can you help an agent tell when a task is really finished? We welcome JavaScript tests, accessibility fixes and reports from macOS and Linux. You can start without an API key.
>
> [Try a broken Save button in your browser](https://elreco.github.io/opendive/guides/vibe-coding/#draft-lab) · [Watch a Windows test (21s)](https://elreco.github.io/opendive/demo/draft-check.mp4) · [How to verify the result](https://elreco.github.io/opendive/guides/verify-ai-actions/)
>
> [Good first issues](https://github.com/elreco/opendive/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) · [Help wanted](https://github.com/elreco/opendive/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22help%20wanted%22) · [Roadmap](https://github.com/elreco/opendive/milestone/1) · [Meet the community](https://github.com/elreco/opendive/discussions/51)

## Download

| Desktop | Installation |
| --- | --- |
| [Windows](https://elreco.github.io/opendive/download/) | x64 or ARM64. GitHub installers are unsigned. The [Microsoft Store](https://apps.microsoft.com/detail/9PC95D0GF9H9) updates separately and may have an earlier version. |
| [macOS](https://elreco.github.io/opendive/download/) | Apple silicon or Intel. Ad hoc signed, without Apple notarization. Check microphone, screen recording and accessibility permissions. |
| [Linux](docs/linux.md) | x64 or ARM64. Install the desktop tools for your session and check the Wayland notes. |

[SHA-256 checksums and packages](https://github.com/elreco/opendive/releases/latest) · [Source ZIP](https://github.com/elreco/opendive/archive/refs/heads/main.zip) · [Setup guides](https://elreco.github.io/opendive/guides/)

## Quick start

The [desktop companion](docs/desktop-companion.md) has four modes. Choose **Dry run** to preview actions, **Background** to target one window, **Drive** for foreground control or **Guide** for visual help.

**Already use ChatGPT?** [Connect your account](https://elreco.github.io/opendive/#chatgpt) in **Settings → Connection → ChatGPT subscription · Codex**. You need [Codex CLI](https://developers.openai.com/codex/cli/) and a plan with Codex access. No API key is required. Your plan’s Codex usage limits apply.

**Optional live video** · With ChatGPT selected, enable **GPT-Live 1.2** under **Settings → Voice & language** for continuous main-screen video and two-way voice. Start manually with the microphone. This preview requires a separately billed OpenAI API key. [How sharing and actions work](https://elreco.github.io/opendive/guides/voice/#how-do-i-use-gpt-live-1-2-with-chatgpt).

1. **Try the bar.** Choose **Skip for now**, enter `label Hello` and press Enter. Try `open downloads`. Both work without an account.
2. **Choose a connection** for a request like “Where is the export button?” Open **Settings → Connection**, select a model and check **Permissions** before speaking.
3. **Preview an action.** Select **Dry run** and ask for a change. Check the first proposed steps, then switch to **Drive** to send input. OpenDive automatically offers [native Cua tools](docs/cua-driver.md#native-sequences) to compatible models.

![Preview a proposed action in the OpenDive bar](docs/screenshots/simulation.png)

## Connect a coding agent

[Connect your coding assistant to the desktop](https://elreco.github.io/opendive/guides/desktop-mcp/) with OpenDive’s [local MCP server](docs/mcp.md) over stdio. Each screen image and desktop action requires a separate approval. This feature is available from source and in builds that include the launcher.

## Inside OpenDive

| While you work | What happens |
| --- | --- |
| **Background work** | Choose **Background** in the companion and select an open window on any display. Review each proposed call. OpenDive stops if the app cannot accept background input. [Supported connections and limits](docs/cua-driver.md#background-windows) |
| **Browser tasks** | In Settings → Workspace, open a temporary browser or opt in to connecting your signed-in browser for web tasks. [Browser controls and permission limits](docs/cua-driver.md#work-in-a-browser) |
| **Action review** | Review predictable steps together in a [native Cua sequence](docs/cua-driver.md#native-sequences). With local Whisper, you can optionally answer routine prompts by voice. [Review settings and limits](SECURITY.md) |
| **Change request** | Edit a running request or interrupt by voice. OpenDive stops pending work and includes the prior goal and action types in the next request. Completed actions stay in place. |
| **A window changes** | Before sending input, OpenDive can wait for focus to settle or ask the model to look again. It drops stale coordinates. An uncertain click or changed text field can still stop the task. |
| **An app name is approximate** | OpenDive asks you to confirm a unique inferred match. If several apps fit, use a more specific name. |
| **Session activity** | Inspect up to 50 recent requests in History. Check steps, durations and any usage or costs returned by the provider. Clear the list or quit to discard it. |

<img width="49%" src="docs/screenshots/companion.png" alt="Correct an instruction in progress"> <img width="49%" src="docs/screenshots/compact.png" alt="Compact voice controls">

<details>
<summary>Explore the bar, connections, permissions and session history</summary>

<table>
<tr><td width="50%"><img src="docs/screenshots/command.png" alt="Light command bar with a typed calendar request and active ChatGPT model"></td><td width="50%"><img src="docs/screenshots/listening.png" alt="Dark listening bar with a calendar answer, waveform and stop control"></td></tr>
<tr><td align="center">Type a request</td><td align="center">Ask out loud</td></tr>
<tr><td><img src="docs/screenshots/connect.png" alt="ChatGPT sign-in detected and voice-capable model selected"></td><td><img src="docs/screenshots/permissions.png" alt="Permissions checklist for desktop control, screen capture and microphone"></td></tr>
<tr><td align="center">Choose your connection and model</td><td align="center">Check permissions before listening</td></tr>
<tr><td><img src="docs/screenshots/gemini.png" alt="Google Gemini Live connection with the model and screen sharing notice"></td><td><img src="docs/screenshots/openrouter-neon.png" alt="OpenRouter API connection and model selector"></td></tr>
<tr><td align="center">Stream with Gemini Live</td><td align="center">Choose an OpenRouter model</td></tr>
<tr><td><img src="docs/screenshots/studio.png" alt="MonstarX Studio with its local Qwen4 model and Whisper ready"></td><td><img src="docs/screenshots/minicpm.png" alt="MiniCPM Live showing the local server and screen sharing notice"></td></tr>
<tr><td align="center">Use a model loaded in Studio</td><td align="center">Ask MiniCPM about your screen offline</td></tr></table>

<img width="49%" src="docs/screenshots/settings-voice.png" alt="Voice and language settings"> <img width="49%" src="docs/screenshots/activity.png" alt="Session activity and step timing">

[Model picker](docs/screenshots/choose.png) · [Custom connection](docs/screenshots/custom.png) · [Languages](docs/screenshots/languages.png) · [Suggestion](docs/screenshots/suggestion.png) · [Vercel](docs/screenshots/vercel.png)

</details>

## Choose a connection

In **Settings → Connection**, start with the suggested models. You can save a separate preference note for each provider in **Settings → Memory**. **All compatible** expands a long list and keeps your selection when you collapse it. Suggestions use provider capabilities and your saved choice. They are not speed benchmarks. **Voice input** means the model can receive speech. It does not imply continuous video or spoken replies.

| Goal | Start here |
| --- | --- |
| Talk while the screen changes | [Gemini Live, OpenRouter Live or OpenAI Realtime](https://elreco.github.io/opendive/guides/voice/) for native audio. Check the screen indicator for the active sharing mode. |
| Use Claude | [Choose a compatible Claude model](https://elreco.github.io/opendive/guides/voice/#can-i-use-claude) with an OpenRouter, Vercel AI Gateway or TrustedRouter key. Use local Whisper to speak. Gateway charges apply. |
| Ask about a screenshot | [ChatGPT via Codex](https://elreco.github.io/opendive/#chatgpt) or a vision model through OpenRouter API, OpenAI API, Vercel AI Gateway or a compatible endpoint. |
| Keep processing on this computer | [Local setup](docs/local.md) with a local vision model and Whisper for speech recognition. |

**Live screen** can keep sending images when the microphone is muted. **Snapshots** sends images with requests and actions. Use **Stop** to end a session. Simulation can still send data to a provider. Set **Speak replies** and the reply engine in **Voice & language** where supported. GPT-Live streams its own audio. Speech recognition and spoken replies are separate choices.

## Speed and accuracy

Both models ran the same ten tasks in simulated Windows apps. Each task required two correct clicks and a fresh confirmation code.

[![Median first click, total time and success rates for ten shared OpenDive tasks](docs/benchmarks/performance.svg)](https://elreco.github.io/opendive/#latency)

[Explore each result](https://elreco.github.io/opendive/#latency) · [50-task benchmark](docs/latency.md#isolated-tasks) · [Recovery and form tests](docs/latency.md#recovery-tests) · [Test a model on a changing screen](docs/latency.md#testing-a-provider-against-a-changing-screen)

## Local commands

Try `open Firefox`, `scroll down` or `press space`. [Built-in commands](docs/commands.md) can act immediately without calling a model. Both command and model paths use [Cua Driver](docs/cua-driver.md) for standard app launches and desktop input. [Experimental niri and Sway support](docs/linux.md#niri-and-sway) handles scrolling separately.

### Illustrated workflows

| [Amazon orders → expenses → email](https://elreco.github.io/opendive/#orders) | [Voice controls for a music player](https://elreco.github.io/opendive/#mix) |
| --- | --- |
| [![Filter orders and draft an expense report](docs/demo/orders-preview.jpg)](https://elreco.github.io/opendive/#orders) | [![Control an evening mix by voice](docs/demo/mix-preview.jpg)](https://elreco.github.io/opendive/#mix) |

Both demos use [scripted scenes](demo/showcase/README.md). For timing data, see the [historical replays](demo/README.md) and [engineering notes](https://elreco.github.io/opendive/inside-opendive/).

## OpenDive vs. OpenAI Skydive

OpenDive is an independent open-source alternative to [OpenAI Skydive](https://openai.com/index/meet-skydive/). You choose the model, speech engine and sharing mode. The online and offline options have different capabilities and response times.

<details>
<summary>How voice requests reach the desktop</summary>

![Local speech recognition, direct commands and screen-aware requests](docs/voice-paths.svg)

[Measure latency on your setup](docs/latency.md) · [Test data](docs/benchmarks/README.md)

</details>

## Frequently asked questions

**Is it free?** The app and built-in commands are free. Hosted models, voice services and subscriptions may cost money. A missing cost in Session activity means the provider may have omitted it.

**Can I interrupt it?** Use **Stop** in the bar or tray. To approve a reviewed action, check the target and choose **Allow once**. [About action review](docs/commands.md#reviewing-an-action).

**Can I use the keyboard?** Type directly in the bar. While it has focus, press **Ctrl+D** or **⌘D** to start voice input or toggle the microphone. The chevron reduces the bar. Click its label to expand it.

## Build from source

Use Node.js 24 and npm. On macOS, install the Xcode command line tools with a macOS 14 or newer SDK. On Linux, follow the [desktop setup](docs/linux.md) first.

```sh
git clone https://github.com/elreco/opendive.git
cd opendive
npm ci
npm run driver
npm start
```

Run `npm run check` for the project checks and `npm run smoke` for the Electron smoke test.

[Contribute](CONTRIBUTING.md) · [Report a bug](https://github.com/elreco/opendive/issues/new?template=bug.yml)

<p align="center">
  <a href="https://github.com/elreco/opendive/actions/workflows/ci.yml"><img alt="Build and test" src="https://github.com/elreco/opendive/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-1767d6"></a>
  <a href="docs/linux.md"><img alt="Hyprland setup" src="https://img.shields.io/badge/Hyprland-XWayland-165d74"></a></p>

## Contributors

Thanks to everyone who [contributes code](https://github.com/elreco/opendive/graphs/contributors), reports issues and tests releases on different desktops. [Join the discussion](https://github.com/elreco/opendive/discussions/51) or [share a reproducible bug](https://github.com/elreco/opendive/issues/new?template=bug.yml). Use dummy data and remove personal information from screenshots and logs.

## Credits

OpenDive builds on [Opensky](https://github.com/saadkamal/opensky). The original measurements, benchmark inputs and engineering article come from that project. OpenDive's [illustrated demos](demo/showcase/README.md) use fictional data. [Recording credits](demo/README.md#credits).

## License

[MIT](LICENSE). Third-party software, model weights, media and hosted services have their own terms.

Copyright 2026 Saad Kamal and Opensky contributors.
