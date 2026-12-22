Desktop commands without an API key
Control your PC or Mac without an API key | OpenDive
Try typed commands to open apps, zoom, switch tabs and scroll without a model. Learn when OpenDive sends a request to an AI service.

Type `label Hello` to try OpenDive without connecting a provider. You should see a temporary label. This test needs neither an API key nor a microphone.

The label and folder shortcuts are handled by OpenDive. To test the bundled [Cua Driver](../desktop-control/), open a long page and type `scroll down`. Standard mouse and keyboard commands use the same driver whether a model is connected or not.

## Start with an empty browser window

1. [Install OpenDive](../../download/). On first launch choose **Skip for now**. If you already have a Live connection, press **Stop** before testing.
2. Open an empty browser window. Bring up the OpenDive bar from its tray menu or use the shortcut shown in **Settings → General**.
3. Enter one phrase at a time. Return to the browser between tests if it loses focus.

| Type this | What to expect |
| --- | --- |
| `open a new tab` | The browser opens a tab. |
| `zoom in` | The page appears larger. |
| `reset zoom` | The page returns to its default scale. |
| `scroll down a bit` | The area under the pointer scrolls on a long page. |
| `open downloads` | The file manager opens your Downloads folder. |

## How do I open an app by name?

Type `open Firefox` in the command bar if Firefox is installed. On Windows, `open browser` uses your default HTTPS browser. If you need the exact name, check **Settings → Workspace → Apps & tools → Applications**. If several names match, choose the right entry yourself. Windows can prevent interaction with elevated apps. [Check desktop permissions](../desktop-control/) if launching works but typing fails.

## When does a command leave the computer?

OpenDive checks typed commands against its built-in phrases first. Extra words can turn a local command into a model request. A connected model may then receive text and a screen image. Live connections can already be streaming during a command.

For an offline check, start without a provider and disconnect from the network. The typed examples above can still run. For voice, [set up local speech recognition](../offline/).

[Full command reference on GitHub](https://github.com/elreco/opendive/blob/main/docs/commands.md)
