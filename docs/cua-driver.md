# Control your desktop with Cua Driver

OpenDive includes [Cua Driver 0.86.0](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.86.0). The desktop packages include the driver, its notices and the OpenDive Sunset halo. You can use the command bar without opening any advanced tools.

The desktop uses 0.86.0. For temporary tabs and opt-in connections to existing browsers, OpenDive bundles a separate 0.84.1 executable. It provides the scoped tab and control commands removed in 0.85.0. The model has no direct access to raw Chrome DevTools Protocol commands. The permission for an existing profile stays with its dedicated browser session.

The button below the prompt shows the current mode. Open it for **Dry run**, **Background**, **Drive** and **Guide**. The clock button opens **History**. The active step appears during a task.

For a drag, OpenDive checks both targets before dispatch and compares the area between them afterwards. A visual change alone cannot establish that the task succeeded. When a gesture is inconclusive, OpenDive captures a fresh view for the model. The model can pursue independent steps while the uncertain drag remains protected against replay. Check the result before repeating it.

## Try it locally

1. Choose **Skip for now** or stop any live voice session.
2. Type `open Firefox` if installed, or try `open browser`. On Windows the latter uses your HTTPS default. French commands such as `ouvre Firefox` also work.
3. If an app name is ambiguous, **Settings → Workspace → Apps & tools → Applications** lets you find it manually. The overview checks the driver connection and loads no installed app list.
4. Type `scroll down` with the pointer over a long page. Use **Stop** in the bar or tray to interrupt an action. Completed actions stay in effect.

## Websites and installed apps

A connected model decides whether a name refers to a website or an installed app. When no exact installed application is found and no input was sent, OpenDive can return that observation to the model so it can reconsider. On Windows, Cua Driver 0.86.0 accepts a URL-only `launch_app` call through its `urls` field. On macOS and Linux the system HTTPS handler opens web links. Native launches and input stay with Cua Driver.

A browser may reuse its current window. OpenDive treats a website request as a screen change even if the window ID stays the same. Remaining actions based on the previous tab are skipped. The model receives a fresh image and should wait if loading is incomplete. An accepted launch alone does not establish that a website loaded.

## Editing in an application

The model can use a native `drag` for direct manipulation. OpenDive checks the start and end against the observed screen and maps both to display pixels. The driver performs the gesture. The model still needs to check whether the visible change matches the request. Labels, lines and boxes drawn by OpenDive are temporary overlays.

## How requests reach the desktop

```mermaid
flowchart TD
    bar[OpenDive command bar] --> local[Recognized local command]
    bar --> model[Model request]
    local --> checks[OpenDive checks and approvals]
    model --> native[Named Cua functions for known controls]
    model --> visual[Visual actions and shortcuts]
    native --> checks
    visual --> checks
    checks --> driver[Cua Driver]
    driver --> mac[macOS]
    driver --> windows[Windows]
    driver --> linux[Linux]
```

Typed built-ins can skip the model. A request such as “find the next meeting in this calendar” may need a model to interpret the screen. An active Live session can transmit audio and screen updates even during a simple command. See [what leaves your computer](../SECURITY.md).

**Cua Driver is the only execution engine for launching apps and sending mouse and keyboard input in standard mode.** Both routes share it. If an action fails, OpenDive surfaces the error instead of retrying through another input engine.

| Request | What runs |
| --- | --- |
| `open Firefox` | OpenDive resolves the installed app through Cua Driver and asks it to launch the app. |
| `scroll down`, `click` or `press Enter` | OpenDive checks the request. Cua Driver sends the input. |
| `open downloads` | OpenDive opens a known folder through the operating system. |
| `label Hello` | OpenDive draws a temporary annotation. The agent cursor itself is rendered by Cua Driver where supported. |

OpenDive manages voice, providers, screen sharing, recording, window focus checks and action approvals. The opt-in [niri and Sway mode](linux.md#niri-and-sway) disables AI and voice. It uses `wlrctl` for scrolling and `grim` with `wl-copy` for screenshots.

See the [command dispatcher](../app/main.js), [Cua action mapping](../app/cua-actions.js) and [driver connection](../app/cua.js).

## How does OpenDive keep track of unfinished work?

After an action, OpenDive returns the result and an updated view to the model. When the current request is available as text and fits in 2,048 characters, OpenDive can include it again with this feedback. This reminder belongs to the current request. It does not grant approval or restart a stopped task.

If two tool requests overlap, OpenDive can tell the model which call it skipped and ask it to work from a new observation. Predictable steps in one validated batch can still run together. An empty model reply after an action leaves the result unconfirmed. Check **Settings → History** and the destination app before asking again. MiniCPM Live is read-only.

## Continue an unfinished request

When the model stops with skipped actions or an uncertain result, check the last change. If **Continue** appears, select it within two minutes to let the same provider inspect the current view and work on the remaining goal. The button requires a known request, such as a typed command or an available transcript. It cannot recover an audio-only request without a transcript.

**Continue** preserves a record of the inputs still missing. For example, clicking back into a field leaves a skipped edit pending. Typing the draft still leaves a skipped Enter key pending. The app asks the model to inspect the result after it sends a recovered input. History shows action names without the draft or keystrokes.

When a target changes and a replacement input is only marked **Sent**, a new screenshot or a window read can show an intermediate step. OpenDive keeps **Check result** available across **Continue** until a Cua verification or a sequence with successful checks provides evidence. Each check covers only the conditions the model chose. If the app does not expose a verifiable state, inspect the result yourself.

The app discards queued steps and keeps its duplicate checks. The model may still misjudge the result. Check messages, submissions and payments before continuing. Dismiss, Stop, changing windows in the scope picker or starting another task clears the option. A denied approval cannot be resumed this way.

## How does a desktop plan stay attached to the screen?

For regular Windows model input, OpenDive takes the foreground window handle and process ID alongside the frame. It rechecks both and the primary monitor before typing or pressing a shortcut. [Cua's exact window target](https://github.com/trycua/cua/blob/cua-driver-rs-v0.86.0/libs/cua-driver/rust/Skills/cua-driver/WORKFLOW.md) receives foreground delivery. A refusal never falls back to global typing. If the intended window is on another display, bring it to the primary display or select it in window mode. A window that spans monitors is associated with its largest visible portion. This check alone does not establish which field inside the window is focused.

The model can make many calls for one request. Each `desktop` call takes one step and returns a fresh view for the next decision. If a provider proposes multiple desktop inputs together, the model gets a correction before any of those inputs run. The new observation covers redundant trailing waits. For predictable sequences in one window, Cua's `run_steps` can still execute up to 64 steps and return its final observation. Local commands and saved workflows keep their separate behavior.

If input is withheld, the bar shows the action name separately from the assistant's explanation or question. An unconfirmed reply is excluded from spoken playback and local conversation history. A discarded wait alone does not count as a missed edit.

## What happens when a click changes windows?

On Windows, OpenDive can use a [Cua element token](https://cua.ai/docs/cua-driver/reference/mcp-tools/click-and-type) for a single click at the center of an identified button. A local Cua window snapshot must match the reviewed process, window, role, name and physical bounds. The element must support invocation. The driver receives its token and tree revision with foreground delivery for standard model actions. OpenDive rechecks the approved target before dispatch.

Other standard clicks, including right-clicks and double-clicks, use desktop coordinates. The [Windows driver checks foreground before and after sending input](https://github.com/trycua/cua/blob/cua-driver-rs-v0.86.0/libs/cua-driver/rust/crates/platform-windows/src/input/mouse.rs). A refusal before input means no click was sent. A warning after dispatch means the click may already have taken effect. Check the destination window before trying again, especially for payments and messages.

When a standard model click changes the foreground window, OpenDive drops queued actions and the previous screenshot. The model must inspect a new screen before acting again. A local command reports the transition. A saved workflow stops at the transition. OpenDive never retries a failed background click as a desktop click.

## If a target changes before input

OpenDive starts the screen capture and local accessibility read together. If the foreground window changes during capture, OpenDive retries once. On repeated changes, Adaptive waits for a stable window and takes a fresh image. Other modes pause. A cached image is only reused in the same foreground window.

On macOS 14 and later, screen observations use ScreenCaptureKit in the OpenDive process and exclude its own windows. The bar can remain visible during repeated observations. On other desktops where window exclusion is unavailable, OpenDive parks the bar for the duration of a request and restores it afterwards. Stop remains available through the tray. Desktop input still requires a valid foreground target.

On macOS, the floating command window gives keyboard focus back to the previously active application while remaining visible. If the intended application cannot regain focus, OpenDive pauses desktop input and keeps the bar available.

Accessibility observations run in a separate local process on macOS. A stalled or failed accessibility call invalidates the observation and can be retried on the next screen read without closing the command bar.

For a reviewed `get_window_state` request without screenshots, OpenDive can compare against the previous complete snapshot for the same process, window, options and task. It uses an explicit snapshot ID when the driver supports `since`. Pre-click checks still read fresh controls. A smaller reply does not authorize an action.

A temporary foreground change can occur while an approval closes. OpenDive waits briefly for the original window without bringing another app forward. If an animation changes pixels near a verified button, the Windows check compares the button itself, its border and identity again. A new button at the old coordinates is not enough.

For a stale model action detected **before dispatch**, OpenDive discards the rest of the batch and returns the reason to the model for a fresh observation. The desktop adapters start with 20 tool calls or decision rounds, depending on the protocol. Each batch with an observed change or a verified action allows one additional call or round, up to 60 total. A changed image can reflect activity without proving the goal was met. Waiting, inspecting or repeating a rejected proposal does not earn extra calls. Longer tasks can use more provider quota. Stop remains available. The new proposal goes through the normal approval checks. If the driver may have sent a click, OpenDive does not automatically retry it. Check the destination before repeating a request. Cancellation or a real takeover stops recovery.

[Recovery tests](../test/tasks.test.js) · [Windows foreground transitions](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getforegroundwindow)

## Why can typing pause?

For standard Windows typing and sensitive shortcuts, OpenDive can compare a focused edit field, button or combo box before and after review. It checks a local identifier, position and nearby pixels. This check reads no field value. The shared screen image can still contain text. A different target stops input. A brief repaint can settle during two more checks after 130 and 380 ms. If the same field still looks different, OpenDive can show one fresh preview for approval before dispatch. It never resends input to resolve a repaint. If Windows cannot identify a supported field at the start, the broader screen comparison still applies.

## Cursor and voice

While a Live model is working, four consecutive loud 20 ms microphone blocks can cancel pending work locally before the server reports new speech. This is a sound level threshold. Background noise can trigger it. Use Stop for a deliberate cancellation. A dispatched action may still finish.

With local Whisper, interrupt an active request or correct the last one while listening in the same session with “Actually, use the second one” or “Non, plutôt le deuxième”. An explicit correction can reuse the current goal and action names once, for up to 30 seconds. Only the final transcript can revise a task. Review the new proposal before sending it. This shortcut is available when OpenDive knows the original instruction and is listening outside an approval. Stop clears the context. A new request never inherits approval.

In Adaptive mode a model can act directly on a fresh [Cua element token](https://cua.ai/docs/cua-driver/reference/mcp-tools/click-and-type) or an exact process and window pair. These calls still honor configured approvals and yield to typing and held mouse buttons. They do not depend on the position of your mouse or on the command bar releasing focus. A stale token requires a fresh observation. Coordinate gestures still use the desktop checks.

Models with function calling can request native window management, menu actions, and token-based input directly when advertised by the driver. New tool calls can repeat a gesture after a fresh observation. The same transport ID is not a new command. Use the actual result to decide whether another action is needed.

**Adaptive** is the default pointer tolerance. Model clicks and scrolling require their own target. An explicit local command such as **click** can still use the current pointer. Mouse movement alone leaves the task running. When OpenDive detects typing or a held mouse button before foreground input, it drops pending input and waits for a short quiet period, even if you switch windows. The model gets a fresh screen and the original goal. It can adapt to your edits without replaying the old plan. Escape or Stop cancels the wait. Actions already sent to Cua may complete. Other modes keep their movement limits. Cua controls the visual glide separately. Keep using Stop to interrupt a task.

Under **Settings → Cursor**, use **Show agent cursor**, **Cursor theme** and **Slower agent cursor**. Choose **OpenDive · Sunset** or **Cua · Original**. Cua renders the pointer where the session supports it. On Windows, Cua draws an orange ring around the target so the system arrow remains visible. Agent moves use Cua’s window overlay. The configured idle timeout is four seconds. The driver decides which actions animate the cursor. Desktop clicks and drags still share the system pointer. An action can still move your pointer or bring an app forward.

**Speak replies** plays the audio returned by Gemini Live, OpenRouter Live or the OpenAI Realtime API. It is on by default. Change it in **Settings → Voice & language**. The optional GPT-Live connection streams its own audio. A previous explicit off setting is preserved. Choose a voice in **Voice & language** for direct Gemini Live or OpenAI Realtime. OpenRouter Live chooses its own default voice. Built-in commands stay silent. Other connections read final answers with an installed voice. You can opt into an API reader under **Reply engine**. This sends reply text to the selected service. Use headphones to limit microphone echo. Stop interrupts playback. Provider audio charges may apply. See [Gemini Live](https://ai.google.dev/gemini-api/docs/live-guide) and [OpenAI Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations).

**Show reply captions** in **Settings → General** is on by default. A short, click-through preview appears only while the bar is minimized. Expanding the bar clears it. It shows up to four lines of the assistant’s reply, with a small dot while text is arriving. Read the full answer in the bar. The caption disappears 6.5 seconds after the final answer or after 20 seconds without a streaming update. **Stop** clears it immediately. Captions stay out of the way of approval prompts and numbered controls. Turn them off before sharing a screen if the text is private. This setting is independent of **Speak replies**.

## Advanced tools

In **Apps & tools → Advanced tools**, the list comes from the running driver's MCP catalog. Select a tool to inspect its schema. Try `check_permissions` with `{}` and review the request before running it. Results in this window stay separate from the model conversation. Tools can change files and applications. Avoid commands you do not understand.

The model receives a limited set of named functions for the current workspace. OpenDive applies your approval settings and can return text from the result to the provider. Scripts, raw executable launches, configuration changes and some other operations are reserved for manual use. A model can request an installed app by display name. OS permission checks still apply to every route.

## Action checks and timing

When the OS exposes a discrete state, OpenDive checks the identity and state of the same checkbox, switch, radio button or tab after a click. A changed screenshot alone cannot confirm that operation. With no discrete state at the start, visual checks still apply. The adapter does not read editable field contents. Stop cancels pending observations.

A pre-dispatch target change can trigger a new observation after three stable samples at 40 ms intervals. Movement or a focus transition during sampling requires six quiet samples at 125 ms intervals. These are minimum waits before re-observation. An input still requires a fresh target and review.

Activity shows time to first dispatch, individual step durations including review time and native batch counts when available. Verified means that the control changed state or every native step passed its requested checks. It does not certify the full user goal. Activity stays in memory.

## Native sequences

When the installed driver advertises them, supported model connections can call `list_windows`, `get_window_state`, `verify_state` and `run_steps` directly. Gemini Live receives the same verification function. OpenDive prefers these named functions for identified controls. The `desktop` function handles visual actions, normalized coordinates, app shortcuts and annotations. It rejects embedded MCP requests. Local vision models retain their one-step visual format. A selected window or tab has its own restricted tool list.

At startup, OpenDive reads the installed driver's tools before cursor initialization finishes. ChatGPT and Gemini receive declarations at setup. Realtime can receive a late catalog through a session update. Chat Completions uses the latest catalog at each new request. No input runs before session initialization finishes.

For predictable work in one window, the model can request up to 64 steps. Standard sessions request foreground delivery when the driver supports it. An explicitly selected background window stays in background mode. Use either the exact PID and window ID or a named target. A window title in the application field can cause Cua to reject the target. Sequence clicks require a control name or element token. Use the desktop action for normalized coordinates and drags. Inspect the target, input and checks before approving the whole list. Cua can wait for a named control and check the result after each change. OpenDive requests a final accessibility observation, preserves partial failures and waits for a new screen before further actions. A postcondition can fail after a click. Check the actual result before asking for another attempt.

See [Cua's batch reference](https://cua.ai/docs/cua-driver/reference/mcp-tools/batch-recording-and-settings) and the [timing notes](latency.md). To exercise a successful sequence and a failed check on Windows, run `npm run driver` and then `node scripts/start.js scripts/check-native-batch.js --force-renderer-accessibility --disable-gpu`. The test targets only its own window.

## Platform notes

- **Windows** runs with your normal desktop permissions. Elevated apps and some background interactions may be unavailable.
- **macOS** uses Cua's embedded host. Allow Accessibility and Screen Recording for OpenDive under Privacy & Security, and Microphone for voice. Use the Permissions screen to check each access or repair a stale registration. Restart after changing permissions when macOS asks. The overlay needs a graphical session.
- **Linux** uses the direct driver on X11. Wayland behavior depends on the compositor and available helpers. Check the [Linux setup guide](linux.md) before relying on screen capture or input.

See the [Cua reference](https://cua.ai/docs/cua-driver/reference), [platform matrix](https://cua.ai/docs/cua-driver/concepts/platform-support), [embedding guide](https://github.com/trycua/cua/blob/cua-driver-rs-v0.86.0/libs/cua-driver/rust/Skills/cua-driver/EMBEDDING.md) and [cursor theme format](https://github.com/trycua/cua/blob/cua-driver-rs-v0.86.0/libs/cua-driver/docs/cursor-themes.md).

## Run from source

```sh
npm ci
npm run driver
npm run test:driver
npm start
```

Windows and Linux request the full MCP catalog with `--legacy-mcp`. The default packed catalog groups actions and omits the individual session controls that OpenDive uses. The embedded macOS host already provides the full catalog.

The staging script verifies the SHA-256 digest of the official archive for each CPU. Windows and Linux use the smaller CLI distributions. macOS uses the standalone executables for the selected architecture and loads the matching SDK from the unpacked npm package. The driver check starts a local session, inspects the catalog and permissions, and checks theme selection. It can install the bundled theme in Cua’s user theme store. No model key is required.

On macOS, the staging script also compiles the ScreenCaptureKit bridge using the Xcode command line tools and a macOS 14 or newer SDK. The bridge is included in the packaged application and uses OpenDive's existing screen capture permission.

The Windows packaging workflow also runs `node scripts/start.js scripts/check-windows-focus.js`. Run it on an isolated interactive Windows desktop. It sends real clicks to a test button in a separate process and checks that the destination takes focus and the button receives exactly one click per case. The test uses simulated approval and screen frames. It does not exercise a live model or an elevated application.

On macOS, `node scripts/start.js scripts/check-macos-focus.js` uses an isolated foreground window in a separate process and the real command bar. It checks that two local requests return focus to the same destination without hiding the bar.

If GitHub's hosted Windows ARM64 session cannot bring the test window forward, the workflow reports a warning. In that case it checks refusal before desktop dispatch and requires exactly one background click on the test process. A successful background check leaves foreground transfer unverified on that runner.

See the [desktop input audit](desktop-input-audit.md) for reproduction steps, evidence and remaining coverage gaps.

## Background windows

Select **Background** in the companion. Choose one open, visible window. Use **Exit background** to return to the main display. The selection lasts until changed or the app quits. A refresh lists windows locally and adds display labels on multi-monitor setups. Coordinates for the regular desktop still refer to the primary display. Wayland compositor sessions, Ollama, LM Studio and MiniCPM do not offer this mode.

A connection with native tools receives the selected process and window IDs. The image channel carries a fixed icon. A reviewed accessibility read can include private text in the selected window. The model chooses when to read the window again after a failed check. Cua reports the executed steps and OpenDive blocks repeats of uncertain inputs. The user can work in a different window while OpenDive requests a control tree, verifies a result or executes a [background sequence](https://cua.ai/docs/cua-driver/reference/mcp-tools/batch-recording-and-settings). Each review includes the exact arguments. OpenDive rechecks the IDs and app after approval and refuses other targets, scripts, desktop gestures and foreground fallbacks. Apps can still open windows themselves. Escape and Stop cancel pending work. They cannot undo dispatched actions.

## Work in a browser

In **Drive**, you can work on the visible page with the mouse and keyboard. Leave automatic browser connection off for screen-only interaction, including drawing on a canvas. OpenDive then offers no tab tools to the model. **Navigation only** in Recent means OpenDive sent a navigation request and no page edits. It does not confirm the requested result.

If a connection is refused, OpenDive stops the request. To continue with screen controls, turn off automatic browser connection, save and start a new request with the page visible.

For signed-in sites, enable **Settings → Workspace → Connect my browser automatically** and save. This is optional. When an assistant with native tools requests an exact Chrome, Edge, Brave or Chromium window, OpenDive starts a separate Cua session. Cua checks the window and prepares access only when needed. It can accept the browser's own debugging prompt if it recognizes it. Other security prompts remain yours. In Windows testing with Chrome 158 the French dialog's buttons were too close for Cua to identify the pair. If it stays open, choose Allow or Cancel in Chrome while the connection is pending. The English test profile connected automatically.

**Open temporary browser** starts a separate signed-out profile. Only the new tab's tools and content are available to the assistant. Exit background mode to close it. Cua also ends idle sessions. Neither mode is available to local vision adapters without native tool calling.

The [native browser tools](https://cua.ai/docs/cua-driver/guides/browsers) use semantic page snapshots and fresh element references. They support clicking, typing, selecting, scrolling, dragging, hovering, page dialogs and HTTPS navigation. Choose your own files for upload and the destination folder for downloads. Cua can emulate reduced motion in the temporary tab. The cursor can appear over a selected tab on Windows and macOS when Cua can map it safely. It stays hidden on inactive tabs. Linux trusted clicks and dialogs can activate the window. Browser support varies by desktop and permissions. Firefox and Safari retain desktop controls.

Review the [debugging risks](../SECURITY.md#browser-access) before connecting. To stop automatic connections, disable the setting and save. To turn off remote debugging, open the browser's Inspect page and uncheck Remote debugging.

## Using existing tool requests with Cua 0.86

The desktop now uses `press_key` for both single keys and shortcuts. For example, Ctrl+Shift+Enter takes `key: "enter"` and `modifiers: ["ctrl", "shift"]`. For `click`, use `button: "right"` for a context menu, `count: 2` for a double-click and `button: "none"` for pointer movement. On Windows, OpenDive keeps pointing on the agent overlay.

OpenDive reads display dimensions with `get_desktop_state` and `metadata_only: "display"`. This call takes no screenshot. Model requests for dimensions accept no arguments. The desktop combines visibility, theme and motion in `set_agent_cursor`. Scoped browser sessions keep their own cursor settings with the 0.84.1 driver.

Cua can stop a sequence when focus changes. Its `executed` count includes the interrupted step. When delivery is uncertain, OpenDive shows an unknown dispatch count in History, protects the attempted step against replay and asks for a fresh observation. Check which actions reached the app before continuing.

Use `get_window_state` with `include_accessibility_tree` for control details. For direct calls, use `include_screenshot` and `max_image_dimension` for images. OpenDive disables screenshots on model-requested window reads. The previous `get_accessibility_tree`, `install_ffmpeg` and `replay_trajectory` tools are gone. Cua's removal of Computer History does not affect the local OpenDive History list.

OpenDive still uses the individual MCP tools and keeps the existing browser allowlist. Upgrading does not grant access to new browsers or profiles.

## Updating the bundled driver

A daily GitHub check compares npm latest with the pinned SDK and checks the six native archives. It opens one review issue per new version. GitHub may mark a driver tag as a prerelease even when npm distributes it as latest. Review the release notes before adopting it.

Run `npm install --save-exact @trycua/cua-driver@VERSION --ignore-scripts`, then `node scripts/cua-updates.js --sync`. Check both architectures for each platform in the lockfile. Compare the six SHA-256 values with the upstream release and update versioned links. Run `npm run check`, `npm run driver` and `npm run test:driver`. Submit both pins in one PR and wait for Windows, Linux and macOS CI. Ordinary builds only use the committed hashes. Update the bundled notices when they change. Review the separate browser pin in `scripts/cua-browser-runtime.json` against the full tab command list before changing it.
