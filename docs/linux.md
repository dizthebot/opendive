# Linux and Omarchy

OpenDive supports **X11** and **Hyprland** (including Omarchy) on one active display. It also supports [GNOME on Wayland](#gnome-on-wayland) and an opt-in mode for [niri and Sway](#niri-and-sway). Run it as your regular user.

## 1. Install the desktop tools

**On Hyprland**, enable XWayland, use one active display and install the capture and window tools. OpenDive uses XWayland to place the bar. Omarchy is optional. On Arch-based distributions such as CachyOS, run

```sh
sudo pacman -S --needed grim xorg-xwayland
```

**In standard mode**, [Cua Driver](cua-driver.md) handles app launches and all mouse and keyboard input on X11, GNOME and Hyprland. The opt-in [niri and Sway mode](#niri-and-sway) uses a separate scrolling helper. On Wayland, consult the [Cua platform matrix](https://cua.ai/docs/cua-driver/concepts/platform-support) for compositor requirements. Screen sharing and desktop input may need separate grants.

**On GNOME with Wayland**, install the portal dependencies if your Ubuntu installation lacks them.

```sh
sudo apt install python3-gi gir1.2-gst-plugins-base-1.0 gstreamer1.0-pipewire
```

For the tray icon, your desktop needs a status notifier host. To save an API key, unlock Secret Service or KWallet.

## 2. Install OpenDive

Choose the [Linux download](https://elreco.github.io/opendive/download/#linux) for your processor. Run `uname -m` to check. Use x64 for `x86_64` or ARM64 for `aarch64`. The examples below use x64. Substitute `arm64` for `x64` on ARM. You can also [build from source](../README.md#build-from-source).

### AppImage with in-app updates

Keep the AppImage in a writable directory. Run these commands from that directory.

```sh
chmod +x OpenDive-1.0.3-linux-x64.AppImage
./OpenDive-1.0.3-linux-x64.AppImage
```

Choose **Check for Updates** in the tray or **Settings → General**. You can opt into daily checks on GitHub. OpenDive asks before downloading and before restarting. For the Omarchy bindings below, use the full path to the AppImage in place of `opendive`.

### tar.gz with manual updates

If your distribution can’t run AppImages, unpack the archive and link the executable. For each update, download and unpack the new archive. If `~/.local/bin/opendive` already exists, check where it points before updating it.

```sh
mkdir -p ~/.local/opt ~/.local/bin
tar -xzf OpenDive-1.0.3-linux-x64.tar.gz -C ~/.local/opt
ln -s ~/.local/opt/OpenDive-1.0.3-linux-x64/opendive ~/.local/bin/opendive
~/.local/bin/opendive
```

Keep the executable and its resources together. Add `~/.local/bin` to your desktop session’s `PATH` if needed. To build from source, run `npm ci && npm run dist:linux` in the repository.

## 3. Set up shortcuts on Omarchy

On other Hyprland setups, bind the terminal commands below in your own configuration. Hyprland can intercept Ctrl + Space and Esc. On Omarchy, run `omarchy menu keybindings --print` to check for conflicts, then copy the [OpenDive shortcuts and window rules](../packaging/omarchy/opendive.lua) into `~/.config/hypr/bindings.lua`. These rules use Omarchy’s Lua configuration and keep the bar floating.

| Shortcut | Terminal command | What it does |
| --- | --- | --- |
| Super + Alt + O | `opendive` | Open OpenDive or bring the bar back. |
| Super + Alt + Esc | `opendive --stop` | End the session and hide the bar. |

If OpenDive is outside your `PATH`, use the absolute path in both bindings. Try the stop shortcut before asking a model to control your desktop.

## GNOME on Wayland

Use a checkout of `main` with Node.js 24 and npm. From the project directory, run `npm ci`, `npm run driver` and then `npm start`. To make your own Linux x64 packages, run `npm run dist:linux`.

OpenDive asks GNOME for permission through the desktop portal. It doesn’t need root, a shell extension or access to raw input devices.

1. Open **Settings → Permissions → Desktop control** and click **Test**, or run your first command.
2. In GNOME’s dialog, choose a display and turn on **Allow Remote Interaction**. Keep **Remember This Selection** checked to skip the dialog next time.
3. Click **Share**. GNOME shows an orange indicator in the top bar while OpenDive can see and control your desktop. Click it to stop sharing. Stop in OpenDive ends sharing too, and so does finishing the permission check. Otherwise it ends after 90 seconds without a command. GNOME keeps the indicator up for at least 5 seconds, even if sharing ended sooner.

**Test cancellation and retry.** In an isolated GNOME Wayland session with only a blank test window, run `npm run test:gnome -- --cancel-first`. Dismiss the first system picker. The test checks that OpenDive reappears, sharing ends and Stop does not restart it. For the retry, share the test display with remote interaction enabled and remember the selection. The remaining checks use a synthetic label and verify that Stop releases the session. This is an interactive test with a temporary profile. Report the distribution, `gnome-shell --version`, installed xdg-desktop-portal and GNOME backend versions, and the observed states. Do not post screenshots or tokens.

**Set a shortcut.** GNOME doesn’t let OpenDive register Ctrl + Space. In GNOME **Settings → Keyboard → View and Customize Shortcuts → Custom Shortcuts**, add one that runs `opendive`, and another that runs `opendive --stop`. Use the full path if it isn’t in your `PATH`.

**Take back control.** Move the mouse, click or press any key while OpenDive works.

OpenDive uses the GNOME portal for capture and permission checks. Cua Driver sends clicks in standard mode. Recording requires an exact match between the selected display and the source Electron offers. If the match is missing or ambiguous, recording stops.

**Typing in other languages.** GNOME can only press keys on your active keyboard layout. For other characters, OpenDive pastes the text and then puts your clipboard back. If you copy something in the meantime, it keeps your new copy. If it can’t save what’s on the clipboard first, it doesn’t paste.

**If Electron reports a sandbox error**, keep the sandbox enabled. Ask your system administrator to check the sandbox policy for your installation.

## niri and Sway

This experimental mode accepts `scroll`, `screenshot`, `open` and `label` in the bar on **one active display**. It skips connection setup, automatic listening and model requests. Quit any running copy of OpenDive first.

Use Node.js 24 and npm in a source checkout. Check that `XDG_CURRENT_DESKTOP` includes `niri` or `sway` and that `niri msg` or `swaymsg` works in the current session. Install `wlrctl` for scrolling and `grim` and `wl-clipboard` for screenshots.

```sh
npm ci
npm run driver
OPENDIVE_WAYLAND_LOCAL=1 npm start -- . --ozone-platform=wayland
```

1. From the tray, choose **Show OpenDive** and check for **Wayland · Local commands only**. Try `label Hello` or `open calculator`. Esc hides the focused bar. Use **Stop** in the tray or run `npm start -- . --ozone-platform=wayland --stop` from the checkout. Global Esc is unavailable.
2. Focus a scrollable page and summon the bar again from the tray or a compositor shortcut bound to the launch command. Type `scroll down` and place the pointer on the visible part of the page outside the bar before pressing Enter. OpenDive waits for focus to return to the original window. **Scrolling goes to the pointer**, which can be over a different window.
3. Hide private content before trying `screenshot`. It copies the whole display to the clipboard without a portal prompt. Clipboard history may keep the image. At fractional scales, the image from `grim` can differ from the display mode by a pixel.

OpenDive exits if you request this mode without an identifiable niri or Sway Wayland session. Check `WAYLAND_DISPLAY`, the compositor socket and any stale Hyprland environment variables. Quit and relaunch without `OPENDIVE_WAYLAND_LOCAL` to return to normal setup.

Keyboard commands including `type` and `press` are disabled because a focus change could send a key to another window. The helpers cannot verify the global pointer position or detect all physical input. Clicks, pointer movement, recording and numbered controls are unavailable.

## 4. Open OpenDive from a launcher

In a regular session, **Start at login** is optional in **Settings → General**. It writes `~/.config/autostart/opendive.desktop`, or uses `$XDG_CONFIG_HOME` if you set it. The entry runs the AppImage when OpenDive is an AppImage, otherwise the installed executable, and adds `--login`. A login start waits in the tray without the bar, microphone or screen sharing. Press the shortcut or choose **Show OpenDive** to begin. Turning the setting off removes the file.

Each entry OpenDive writes carries `X-OpenDive-Managed=true`. OpenDive only changes or removes a regular file with that marker. A file you or another program created, and any symlink at that path, is left alone: OpenDive reports the setting as off and asks you to move the file before it will write its own. An entry you disabled with `Hidden=true` or `X-GNOME-Autostart-enabled=false` counts as off, and turning the setting off removes it.

If the entry cannot be read, for example because something that is not a folder sits at `~/.config/autostart`, Settings still opens. The toggle is disabled and shows the path to fix, and turning the setting on or off never replaces what is in the way.

**Quit OpenDive** from the tray ends the process, so the shortcut stops working until the next login. An `autostart` entry starts it again at login; the Omarchy binding below starts it at any time.

For a desktop launcher that works while OpenDive is closed, save `~/.local/share/applications/opendive.desktop` and point `Exec` at your AppImage or `opendive` binary:

```ini
[Desktop Entry]
Type=Application
Name=OpenDive
Comment=Control your desktop by voice or text
Exec=/home/you/Applications/OpenDive-0.6.2-linux-x64.AppImage
Icon=opendive
Terminal=false
```

Most desktops then list **OpenDive** in their launcher and let you pin it. With the Omarchy bindings from step 3, **Super + Alt + O** already runs `opendive`, which launches it when it isn’t running and shows the bar when it is.

The experimental niri and Sway mode skips login settings. If you use that mode, disable regular autostart first and bind the command [above](#niri-and-sway) in your compositor. A second launch in a different mode will leave the running session alone.

## 5. Check your setup

For niri or Sway, use the four commands [above](#niri-and-sway). On other supported desktops, close private windows and open a blank document. Try these commands in the OpenDive bar.

| Type in the bar | What to check |
| --- | --- |
| `label Hello` | A temporary label appears on the desktop. |
| `screenshot` | Paste the captured image into a local image editor. |
| `type Hello` | The word “Hello” appears in the document when focus returns. |
| `scroll down` | Point at a scrollable page and check that it moves. |

If you use display scaling, check that the pointer lands where you expect. **Stop if a click is off target.** On Linux, OpenDive can detect pointer movement during a task but can’t reliably detect when you start typing.

## If something doesn’t work

- **Only the tray appears on Hyprland.** Quit OpenDive completely from the tray. Check that `echo "$DISPLAY"` prints an XWayland display and `echo "$HYPRLAND_INSTANCE_SIGNATURE"` is set. Version 1.6.1 selects X11 at process launch. On 1.6.0, try `./OpenDive-1.6.0-linux-x64.AppImage --ozone-platform=x11`. If the GPU process still crashes, add `--disable-gpu` to the same command. Keep the sandbox enabled.
- **The bar or pointer is misplaced.** The bar uses XWayland for positioning. On Hyprland, OpenDive reads the display size and cursor position with `hyprctl` and uses Cua for desktop actions. See [Omarchy bindings](https://github.com/basecamp/omarchy/blob/master/config/hypr/bindings.lua) and [Hyprland dispatchers](https://wiki.hypr.land/configuring/core/dispatchers/).
- **Typing, clicking or capture fails.** Check Cua permissions and compositor support. Hyprland screenshots require `grim`. Screen recording uses Electron and may require desktop portal support.
- **An app won’t open.** Check the name under **Settings → Workspace → Apps & tools → Applications**. Enter the exact display name or launch it there.
