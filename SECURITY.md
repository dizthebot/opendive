# Security and privacy

[Report a vulnerability privately on GitHub](https://github.com/elreco/opendive/security/advisories/new). Include the version, your desktop setup, steps to reproduce the problem with sample data and the likely impact. Keep keys, recordings, personal screenshots and exploit details out of public issues. Security fixes target the main branch.

## Before you let OpenDive act

OpenDive can click and type in apps with your desktop permissions. A model can misread a request, pick the wrong window or follow malicious instructions on a page. OpenDive runs local approval checks for model actions. The app can’t determine every consequence of a shortcut or click. Keep private windows closed, watch each action and use a separate desktop with sample data when testing.

**Press Stop in the bar or tray to end the session.** You can use the tray even when the bar is hidden. Stop cancels pending work. It can’t undo a click or keystroke that already reached an app. On Omarchy, set up the [stop shortcut](docs/linux.md) before testing.

## What leaves your computer?

| Connection | What gets sent and where |
| --- | --- |
| Built-in commands | No model call. Screenshots replace the clipboard contents. Recordings go to local files. Clipboard managers and sync services may keep copies. Stop any live session first if you want to end sharing. |
| Ollama or MonstarX Studio | Text and screenshots go to the selected local vision server. For speech, Whisper receives command audio on this computer. An exact built-in transcript runs locally without a vision call. Whisper can mishear commands. |
| MiniCPM Live | While listening, one second of audio and a screen image at a time go to Studio’s local MiniCPM server. The server returns text, which OpenDive can read aloud. The server writes temporary media on disk. A crash or forced exit may leave files behind. |
| ChatGPT via Codex | By default, prompts, selected screenshots and voice clips go to ChatGPT through a local Codex process. With [local Whisper](docs/local.md#using-whisper-with-a-chatgpt-subscription) enabled, microphone audio stays on this computer. Exact navigation shortcuts can run locally. Other spoken requests send the transcript and a screenshot to ChatGPT. If Whisper fails, voice stops. OpenDive uses a temporary thread with a desktop tool. An unchanged screenshot usually sends only a note with action results and any enabled control hints. The first wait after a screen transition can resend the settled image once. Codex manages sign-in and may keep local logs or apply its own policies. |
| OpenAI Realtime | OpenAI receives microphone audio while OpenDive is listening, plus prompts and selected screen images. |
| App notes | Optional notes stay in local preferences. When sharing is enabled, notes for the selected Background application are included in model instructions. Matching uses the displayed application name. Other windows with that name may also match. Avoid sensitive data. |
| GPT-Live 1.2 preview | Opt-in under ChatGPT. Starting voice shares your microphone and full main screen with OpenAI via WebRTC until Stop. Mute silences the microphone only. Live delegates transcribed requests to the existing agent. It may attach the preceding exchange for up to 30 seconds. When you enable **Remember what I point to**, ChatGPT may also receive one earlier frame from the shared video with its current screenshot. Its results go back to Live for speech. The main process uses the same encrypted API key slot as OpenAI Realtime to negotiate one session, with session storage disabled. No automatic start or background-window sharing. |
| [OpenAI-compatible API](#custom-gateways) | The server you choose receives your prompt or transcript, custom instructions, recent conversation, tool results and current screenshots. Whisper processes microphone audio locally. Exact built-in commands bypass the server. |
| Vercel AI Gateway | The model list comes from Vercel’s public catalog without credentials. Whisper transcribes speech on this computer. For model requests, Vercel and the selected upstream provider receive your text, recent conversation, tool results and a current screenshot. Exact built-in commands bypass the gateway. |
| DeepSeek API | Whisper transcribes speech on this computer. For model requests, DeepSeek receives your text, recent conversation, tool results and a current screenshot. Your key is used to list models. Exact built-in commands bypass DeepSeek. |
| OpenRouter API | OpenRouter and the providers it routes to receive text and screenshots. Models marked **Voice input** receive voice clips. Other models receive text transcribed by local Whisper when voice is enabled. OpenDive uses OpenRouter’s public catalog to list models. |
| TrustedRouter API | OpenDive uses TrustedRouter’s public model catalog without credentials. For model requests, TrustedRouter and the model provider receive your prompt or transcript, custom instructions, recent conversation, tool results and current screenshots. Whisper transcribes microphone audio on this computer. Exact built-in commands bypass the gateway. |
| Gemini Live · Google AI Studio | Google receives your microphone audio and updates from your primary screen throughout a listening session. |
| Live Realtime · OpenRouter | OpenRouter and the selected model provider (Google for Gemini, OpenAI for GPT Realtime) receive microphone audio and screen images throughout a listening session, including during silence. |

### Custom gateways

Only connect to a server you trust to see your screen and suggest desktop actions. Use HTTPS for remote servers. HTTP works on `localhost`, `127.0.0.1` and `[::1]`. OpenDive rejects redirects, credentials in the URL, query strings and fragments. The URL is stored in plain text, so keep secrets out of the path too.

Enter an optional bearer key in **Settings → Connection** or set both `OPENDIVE_CUSTOM_BASE_URL` and `OPENDIVE_CUSTOM_API_KEY` before starting OpenDive. The environment key takes precedence only at the matching API root. OpenDive never borrows a key from another provider. Changing the host, port, scheme or path clears the previous saved key and turns off automatic listening. A trailing slash makes no difference.

### Local connections

Use [trusted local servers](docs/local.md). Disable Ollama cloud features and Studio network sharing for offline use. OpenDive restricts these requests to IPv4 loopback, rejects redirects and checks model metadata. The checks can catch a wrong server or model. They can’t authenticate another program running under your account. Keep other users and untrusted software away from the ports. The initial model and server downloads require internet access.

### While Gemini Live is listening

**Sharing continues through silence.** A private notification or someone talking nearby can become part of the session. OpenDive samples your primary screen at up to one frame per second and sends extra images with typed commands and the results of actions. In text-only mode, it sends images on demand.

### Active window controls

In source builds, [saved workflows](docs/commands.md#save-and-replay-a-workflow) store names and command templates in plain text in the app data directory. Only save templates you trust. Enter private values at replay time, and stop any live audio or video sharing first. OpenDive keeps recognized workflow requests from the bar and local Whisper out of model conversations. Sensitive workflow steps require approval unless you explicitly select **Never ask**.

OpenDive can read names, roles, locations and local identifiers for supported controls in the foreground window. These checks use macOS Accessibility, Windows UI Automation or Linux AT-SPI on X11. The control map excludes editable values and password fields. To identify a Windows button, OpenDive may also request a local Cua accessibility snapshot without a screenshot. This snapshot can contain additional window data, including text values. The automatic lookup uses it locally and does not send the tree, process ID, window handle or element token to a model. These checks run during requests. OpenDive drops the map when you stop or finish a task. Screenshots still cover the primary display.

For [numbered navigation](docs/commands.md#choose-a-control-by-number), OpenDive holds the selected window's control references locally between commands for up to 20 seconds. The overlay receives only badge positions. A numbered click requires local review, including a screen preview, and consumes the list. Stop clears the list. Number commands recognized from typed input or local Whisper do not send the selection or preview to a model.

**Settings → Safety & privacy → Share control names with the model** is off by default. Turning it on adds up to 48 control names, roles and center points to supported model requests. Screen readers may see labels you can’t see in the app, including private text. Filtering can miss sensitive names. Treat the active connection and any upstream model provider as recipients. Changing the connection resets this option. The switch does not control text already visible in screenshots, audio, or previous requests.

In standard mode, [Cua Driver](docs/cua-driver.md) is the only engine for app launches and mouse and keyboard input. Local commands and model requests share this engine. OpenDive performs its own target checks and approvals. The [restricted niri and Sway mode](docs/linux.md#niri-and-sway) uses a separate scrolling helper. Cua Driver runs under your user permissions. OpenDive requests a standard session and sets DO_NOT_TRACK for the MCP process. On macOS, the embedded host inherits OpenDive’s system permissions. Stop if the wrong app receives focus or a target moves.

**Apps & tools → Advanced tools** lets you run individual driver tools after inspecting their arguments. They may execute scripts, read private data or modify files. Manual tool results are displayed locally. A model-requested raw tool call requires approval unless you explicitly select **Never ask**. Its text result may be sent to the model. Scripts, executable paths and some configuration operations are reserved for manual use. Native tool calls have their own semantics and may operate on an entire window or app. Only approve calls you understand.

A reviewed `run_steps` call can send up to 64 actions to one named target or window ID. The approval covers the full list. Confirm every step and the intended window. OpenDive requests background delivery. A failed check can follow a successful action, and stopping cannot undo earlier steps. A final accessibility observation can include private text, even with automatic control sharing off. Approving a native request allows its text result to go to the model.

**Speak replies** is on by default. Gemini Live, OpenRouter Live and OpenAI Realtime provide native audio. Other connections use an installed local voice by default. Selecting an optional cloud reader sends up to 3,000 characters of each final reply to Google or OpenAI for speech synthesis, even with a local model. This may include private screen content quoted in the reply. The reader receives no separate screenshot or microphone recording. Muting the microphone keeps the session open. Live screen updates and provider charges can continue until Stop. An explicit off setting is preserved. Anyone nearby can hear responses, including answers to typed requests. Disable playback in **Settings → Connection** before working with private information. Check your provider’s audio rates. The microphone meter uses the existing local audio stream.

The website action accepts HTTPS homepages. It rejects credentials, explicit ports, paths, query strings and fragments. Model-inferred destinations require approval unless you explicitly select **Never ask**. Check the destination before allowing it. The browser can still follow redirects and use existing signed-in sessions. Cua Driver handles the Windows URL request. The system HTTPS handler opens links on macOS and Linux.

### Browser access

[Automatic connection](docs/cua-driver.md#work-in-a-browser) is off by default. Enabling it authorizes Cua to enable remote debugging and approve a recognized browser connection prompt during web tasks. The debugging interface can expose the whole signed-in profile, including cookies and storage, to local processes. Use it only on a trusted machine. Closing the session can leave the browser setting enabled. Disable it in the browser's Inspect → Remote debugging page. Changing providers resets the OpenDive permission.

Window and tab titles, URLs, page text and field values may reach the chosen model. Connected browser navigation also supports HTTPS paths and queries. Page content may be misleading. **Never ask** skips built-in action review, including browser edits. File tools still require local selection. External MCP clients and Apps & tools do not inherit this session.

On Windows, the command bar is excluded from supported screen captures by default. In **Settings → General**, you can show it in the taskbar and Alt + Tab independently. Enabling **Allow screenshots of the bar** can expose prompts, replies and settings in recordings, remote support and screen sharing. Turn it off again before working with private content. Approval panels keep their own capture protection.

Assistant replies can also appear in a temporary caption next to the command bar. The caption uses the overlay's separate capture protection on supported Windows systems. Screen sharing and recording tools can still capture visible text depending on the platform and capture method. To keep captions off your desktop, disable **Settings → General → Show reply captions**. The full answer remains in the bar.

The optional [MCP launcher](docs/mcp.md) starts a separate stdio session. Only use it with a trusted client. Each approved observation sends a full primary screen image and, when available, the current app name to that client. It may send them to a remote model. Each click, scroll, text entry or launch requires approval, even under **Never ask**. Review the intended destination before accepting. A Stop cannot undo a dispatched action.

For an unfinished model request, **Continue** can retain the original instruction, a short action summary and duplicate protection data in memory for up to two minutes. Choosing it sends the instruction and summary with the current view to the same provider. It does not reuse an approval. Stop or clear activity to discard the option.

Session activity keeps short stop categories in memory. Raw provider messages, website addresses and transcripts are excluded from this history. OpenDive stores only the latest keyboard check event in `keyboard-check.json` in the application data directory. It contains a timestamp and reason code. It excludes field values, screenshots, app names and typed text.

Replies support Markdown. Raw HTML is displayed as text, remote images are never loaded, and HTTP or HTTPS links require confirmation before they open in the default browser. Check the destination in the dialog.

By default, OpenDive asks for approval when a model proposes a click, text entry, screen recording, copying a screen region or most key combinations. **Allow once** authorizes one input. Cancel if the target, text or effect looks wrong. A trusted-looking label can be deceptive. Explicit built-in commands can run without a prompt. This review can’t guarantee that an app will handle an action safely.

In **Settings → Safety & privacy → Action approval**, keep **Ask for sensitive actions** selected to review these requests. Built-in app shortcuts, pointer movement, scrolling and safe navigation keys do not prompt in this mode. Model requests to launch an app by its full display name or run a raw Cua tool still require approval. **Ask for clicks only** lets the model type, use keyboard shortcuts, record the screen and replace your clipboard without asking. **Ask for advanced actions** also allows clicks and preserves the limited behavior called Never ask in 1.8.2 and earlier.

**Never ask** skips action reviews for the built-in assistant, including native tools, background tasks, launches, websites, numbered selections and saved workflows. Tool results may include private content and can reach your model without a preview. External MCP permissions and manual-only tools remain separate. Use this mode only with a trusted provider and trusted content. A misread request or a malicious page could trigger an action you didn’t intend.

**Ask for consequential actions** uses local control labels, shortcuts, application identity where available and any declared effect to decide when to ask. It can miss harmful actions, especially in unfamiliar applications and languages. Keep the default for sensitive work. **Voice approval** is off by default. Local Whisper can accept a short affirmative reply for some routine prompts during a voice session. Other voices, speakers or transcription errors could approve an action. Use buttons or keyboard shortcuts in shared spaces. Outside Never ask, native tool requests and numbered selections require manual confirmation.

OpenDive still checks for target changes, user input, repeated actions and cancellation in every mode. Changing providers or the custom API root restores **Ask for sensitive actions**. Model replies and tool results can’t change this setting.

For a request such as “point to the pause button”, OpenDive can check for an exact English text match in a frame it has already shared. The text reader runs locally with bundled files. A match can reposition a visual label. It cannot trigger a click. Treat the marker as a suggestion, especially on a changing screen.

Opening Settings or pressing **Stop** ends sharing. The Google connection keeps its session resumption handle in memory. Read [Google’s data-use terms](https://ai.google.dev/gemini-api/terms) before sharing sensitive content, especially on the free tier.

### When OpenDive starts

**Listen automatically on launch** is optional. If you turn it on, the microphone starts when OpenDive opens. With Gemini Live, OpenRouter Live or MiniCPM Live, screen sharing starts too. Turn it off under **Settings → Permissions** to prevent this on the next launch. Switching providers clears the option by default.

Switching between Google and OpenAI within OpenRouter Live turns off automatic listening, automatic browser connection and control-name sharing. It restores **Ask for sensitive actions**. Save the new connection before enabling those options again. The OpenRouter key stays the same. Each provider has a separate saved preference note.

**Start OpenDive at login** is also optional. It registers an XDG autostart entry on Linux, a login item on macOS or a Run entry on Windows, depending on your system. OpenDive then starts in the tray without showing the bar. A login start never turns on the microphone or screen sharing, even when **Listen automatically on launch** is enabled; voice only starts after you open the bar and ask. OpenDive records no separate copy of this setting, so **Quit OpenDive** leaves the OS entry in place until you turn the option off.

## Dependency checks

Run `npm ci` and `npm run audit:deps` from a clean checkout. [CI](.github/workflows/ci.yml) runs the same checks on macOS, Windows and Linux for pull requests and pushes to `main`. It checks the package registry and SHA-512 integrity fields in the lockfile, inspects installed dependencies, runs [npm audit](https://docs.npmjs.com/cli/v11/commands/npm-audit/) including build tools and verifies registry signatures and available attestations. A moderate or higher advisory fails the check. Use `npm audit --omit=dev` to see production packages separately. Electron itself is a development dependency, so check both.

OpenDive uses NSIS and ZIP for Windows. The packaging tool also declares a peer for Squirrel.Windows, which brings in an older copy of [glob](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g). The project [npm configuration](.npmrc) disables automatic peer installation. `npm ls --all` reports that missing Squirrel peer. The [dependency check](scripts/check-dependencies.js) allows that specific omission and fails on other dependency problems. The [packaging check](scripts/verify-package.js) also rejects build tools such as `glob` in the desktop app.

These checks cover known npm advisories and package integrity. They cannot establish that all code is safe. They do not audit external model servers, downloaded weights or services you connect to OpenDive.

## Update checks

The Microsoft Store edition uses Microsoft Store updates exclusively. Its optional Windows Game Bar widget can show the app or request Stop. Showing OpenDive can start listening if you enabled automatic listening. See [Privacy and reporting](https://elreco.github.io/opendive/privacy/).

### Direct downloads

**Check for Updates** asks GitHub for public releases. The request contains no commands, settings, API keys, screenshots or audio. GitHub receives your IP address. If you opt into daily checks, OpenDive also checks shortly after launch and every 24 hours while running.

OpenDive asks before downloading a package and before restarting. The updater checks the file against the SHA-512 digest in the release metadata. Mac updates also require a valid app signature. The Linux AppImage and its digest come from the same GitHub release, so this check alone cannot protect against a compromised release account.

## Where keys and settings live

- OpenDive ships without provider keys. It encrypts saved keys with Electron’s `safeStorage`. On Linux, it won’t save a key if the only available backend is `basic_text`. You can also use [environment variables](README.md#choose-a-connection).
- On startup, OpenDive keeps its provider credentials in the main process and removes variables ending in `_API_KEY` from the environment it passes to other apps. This leaves your shell unchanged. If an app needs its own key, launch it separately.
- Both OpenRouter connections use the same key. Removing it affects both. TrustedRouter, Vercel AI Gateway, DeepSeek, Google and OpenAI each have their own key.
- OpenDive stores custom instructions and connection preferences in plain text in Electron’s user data directory. Keep secrets out of custom instructions.

## Linux permissions

On GNOME with Wayland, OpenDive uses the desktop portal. GNOME asks first and shows an indicator while sharing is on. Stop ends the sharing session, and only a new command or voice session starts another. If you let GNOME remember the choice, OpenDive keeps a restore token in its settings folder, readable only by your user. To paste text your keyboard layout can’t type, OpenDive briefly puts it on the clipboard, then restores what was there unless you copied something new.

On Hyprland, `grim` can capture a display without a portal prompt. Input tools run as the current user. Never start OpenDive as root or disable the Chromium sandbox to fix a launch failure.

The [niri and Sway experiment](docs/linux.md#niri-and-sway) accepts four commands directly from the bar and disables voice and model requests. If session detection fails, OpenDive exits before loading saved listening preferences. Keyboard commands are disabled because a focus change can redirect keystrokes. Compositor replies can include window titles. OpenDive checks focus locally and retains only the window and process IDs and output name. Scrolling goes to the pointer, which can be over another window. `screenshot` uses `grim` without a portal prompt and `wl-copy` to replace the clipboard. Clipboard history tools may keep the image.

See the [MIT license](LICENSE) for warranty terms.

## Window targeting and personal notes

The background picker displays window titles locally. A model receives the process and window IDs and can receive accessibility text without approval in Never ask mode or after approval in other modes. Window mode withholds desktop pixels and restricts calls to window state, verification and background sequences. Check the target after a window or document changes. An app may open another window as a consequence of an action.

Optional personal notes are plain text stored in local preferences and sent with requests to the selected provider. They carry no approval authority. Disable the option and save to erase a note. Never include credentials. Session diagnostics use action names, counts, states and timings. OpenDive can include a short account of an interrupted action in the next voice observation for up to 30 seconds. No prompts, window titles or action arguments are added to the activity log by these features.
