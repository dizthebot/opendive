Desktop control and permissions
How OpenDive uses Cua Driver on Windows, Mac and Linux
Check app permissions, find installed apps, show the agent cursor and understand why OpenDive pauses before a click or when the pointer moves.

In standard mode, **Cua Driver is the only engine OpenDive uses to launch applications and send mouse and keyboard input**. It ships with the desktop app and runs with your session permissions.

## How does a command reach an app?

- **Built-in command.** Type `scroll down` over a document. OpenDive recognizes the phrase locally and asks Cua Driver to scroll. No model is needed.
- **Model request.** Ask a vision model to click a named button. Compatible models can inspect the window and call Cua tools directly. OpenDive selects the available tools automatically. OpenDive checks the proposed target and applies your approval settings. Cua Driver sends the click if the checks pass.

OpenDive handles voice, screen capture, labels, folder shortcuts and approvals. For example, `label Hello` tests the overlay. To test Cua Driver, use `open Firefox` if Firefox is installed. **Settings → Workspace → Apps & tools** shows the driver connection. The app list and tool console are optional.

If the driver cannot perform an action, OpenDive reports the problem. It does not retry through a second input engine. The [experimental niri and Sway mode](../linux/) is a separate, local-only mode that uses `wlrctl` for scrolling.

## Can OpenDive complete several actions at once?

For predictable steps in one window, a model can request a native Cua sequence. Review the full list before allowing it. A failed check stops the sequence. Earlier clicks may already have taken effect. OpenDive asks for an updated screen before continuing.

In **Settings → Safety & privacy**, keep the default review mode for sensitive work. **Ask for consequential actions** reduces prompts using control names and the kind of input. It can miss risks. With **Voice approval** enabled, local Whisper can recognize a short answer to some prompts during a voice session. Native sequences still require a button or shortcut.

If a target moves, the model may need to inspect the screen again. Selecting a project can reveal another button that still needs a click. If OpenDive shows **Check result**, inspect the app before using **Continue**. The first click may already have worked.

## How do I open a web app?

Describe your goal to your connected model, or use `visit https://example.org/` for a specific homepage. Review the address if the model selects it. On Windows, Cua Driver sends the URL to the browser. On macOS and Linux, OpenDive opens the HTTPS link through the system handler.

For a longer request, OpenDive discards any clicks or typing queued after a website change and gets a new screen before continuing. If the page needs a login, sign in yourself. Use **Settings → History** to check which action ran. A website request by itself cannot confirm that a page finished loading.

## What access does OpenDive need?

| Desktop | What to check first |
| --- | --- |
| Windows | Try a regular, non-elevated app. Windows protects administrator windows and some system prompts. |
| macOS | Under Privacy & Security, grant Accessibility for input and Screen Recording for vision. Restart OpenDive after changing permissions. |
| Linux | Check your session type. X11, GNOME on Wayland and Hyprland have different capture and input requirements. [See the Linux guide](../linux/). |

For speech, check microphone access separately in **Settings → Permissions**. You can also use typed commands.

## How can I see the AI cursor?

Under **Settings → Cursor**, enable **Show agent cursor** and choose a cursor theme. **Slower agent cursor** makes a path easier to follow. The indicator can disappear between actions. The system pointer can move, and a window can come to the front.

## Can I preview or change a request?

Choose **Dry run** in the companion to preview the first proposed steps without executing them. A hosted model can still see the request and screen, and may bill you. Switch to **Drive** for foreground control or **Guide** for [visual instructions without clicks](../../demo/funnel/). **History** lists step timings and any usage or costs reported in this session.

Use **Change request** while OpenDive works on a text or transcribed request. It stops pending steps. Actions already sent remain in place.

## What does “No final confirmation” mean?

The model stopped replying after a tool request. An action may already have reached the app. Check the destination and **Session activity** before repeating the instruction. If you ask for a correction, describe only what remains.

## Why did a click pause?

- **The target changed near the click.** A repaint or focus transition can trigger this even when the mouse is still. Before a model click, OpenDive can wait for the original window, recheck the button or request a new plan from a fresh screen. If the target keeps changing it stops. If a click may already have happened, check the result before you repeat the request.
- **Target looks different.** If the same verified control changes appearance, OpenDive can show an updated preview for a single click. Check the marker and approve only if the action still matches your request. The second preview appears before any click is sent.
- **Pointer moved.** **Adaptive** lets you move the mouse while the model thinks or Cua clicks a verified button in the background. Movement can still interrupt desktop input, especially a click or scroll at the current pointer. Choose **Controller** under **Pointer tolerance** for stick drift.
- **Waiting for approval.** Bring OpenDive forward from the tray and inspect the proposed target before choosing **Allow once**. Cancel if the target or text looks wrong.

## What does Stop do?

Stop cancels pending work and ends sharing. An action already delivered to an app stays in effect. Keep sensitive windows closed and supervise tasks. The default review setting asks before sensitive model actions. Some built-in commands run immediately.

[Driver and advanced tools](https://github.com/elreco/opendive/blob/main/docs/cua-driver.md) · [Details of action review](https://github.com/elreco/opendive/blob/main/SECURITY.md)
