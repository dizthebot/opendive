# OpenDive desktop companion

The companion opens after setup. Choose a mode with the button below the prompt. The clock opens **History**. Switch to the compact toolbar with the rectangle next to Settings. The arrow folds it into a small microphone bar. Your layout choice stays on this computer.

<img width="400" src="screenshots/companion.png" alt="Desktop companion showing the current step, a Stop button and Change request">

<img width="472" src="screenshots/toolbar.png" alt="Compact toolbar with a request to save the diagram">

*The setup screenshots use example tasks in the desktop app. The timings illustrate the interface.*

## Choose how much control to give OpenDive

| Mode | What happens |
| --- | --- |
| Dry run | Preview a proposed action on the current screen without sending desktop input. Your selected model can still see the screen. A preview cannot predict later screens. |
| Background | Pick a window by name, or open a temporary browser when available. Cua limits the task to that target. Support depends on the platform and the control. |
| Drive | Allow Cua to use the foreground mouse and keyboard. Your review preferences still apply. |
| Guide | Ask where to click. The assistant can explain, label and draw on the main display. It cannot type, click, open apps or execute saved workflows. |

End the current task and stop voice before switching modes. Switching out of a temporary browser disconnects it. Guide needs an overlay on a supported foreground desktop. It is unavailable on Wayland. For a first look without sharing your screen, use the offline practice in Connection.

## Build a flowchart with Drive

[Watch the recording](https://elreco.github.io/opendive/demo/funnel/) or [download the editable result](demo/activation.excalidraw). Open an empty canvas on excalidraw.com beside a test spreadsheet. Select **Drive** and ask OpenDive to turn the rows into a Mermaid flowchart. In this example the largest drop is from 960 to 288, a loss of 672 people (70%).

<img width="450" src="screenshots/drive-live.png" alt="OpenDive reporting the finished diagram in Drive mode with GPT-Live 1.2">

You can type the request with a compatible vision model. The recorded voice session uses [GPT-Live 1.2](https://elreco.github.io/opendive/guides/voice/#how-do-i-use-gpt-live-1-2-with-chatgpt) with separate API billing.

## Talk and correct a request

Hold **Hold to talk** in the panel, or focus it and hold Space. On Windows and macOS, you can also turn on **Ctrl + Shift + Space** in Voice & language. If another app owns the shortcut, use the button. Tap the microphone for hands-free listening.

**Releasing the button mutes the microphone. Screen sharing continues until Stop.** Check the sharing indicator by the microphone. Use Stop to end a session.

<img width="650" src="screenshots/settings-voice.png" alt="Voice and language settings with optional live video and local Whisper">

With ChatGPT and GPT-Live 1.2 enabled, OpenAI receives the main screen and mic through a separately billed Live connection. When Live delegates a request to ChatGPT, OpenDive can include the preceding voice exchange for up to 30 seconds. Speaking again can interrupt a pending request. It cannot undo an action that has already reached the app.

**Remember what I point to** is optional and off by default. It includes a small frame from the shared video near the first transcript fragment in the delegated ChatGPT request. The model also gets a fresh screen. The earlier picture helps identify what you meant if the screen changed as you spoke. It is never used as the current control map. Availability and timing depend on the provider.

**Change request** is also available while an action awaits approval. It dismisses the old prompt. Type the correction and check the new proposal. Input already delivered to another application cannot be undone by changing the request.

If a connection drops during a task, **Continue** can appear for two minutes. Choose it to inspect the current state and resume unfinished work. OpenDive keeps the request and a temporary record of dispatched actions in memory to guard against duplicates. The checkpoint expires when you change provider or workspace, clear history, start another task or press Stop. If you see **Check result**, inspect the application before repeating any action.

## Review and reuse

- Replies appear in the bar. If **Show reply captions** is on, a short preview can appear while the bar is minimized. Expanding it clears that preview.
- Open **History** to check step names, elapsed time and reported usage in this session. A dispatched click alone does not prove that the app saved a change.
- Use **Copy** to copy an answer. **Insert** sends a finished answer as literal text through Drive's guarded typing path. Check which field will receive it.
- **Memory → App notes** stores short preferences locally. If enabled, notes go to the model only for a matching application name selected in Background. Different windows of the same app can match. Keep sensitive data out of notes. Switching providers disables sharing.
