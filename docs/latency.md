# How fast is OpenDive?

## OpenDive 1.5.0 recovery timing

A Windows x64 check compared the time spent in `waitForIdle` after a pre-dispatch target change. The same Node 22.16.0 process ran seven trials per version with a fixed pointer, constant foreground ID and real timers. No action was sent.

| Version | Median | All seven samples in ms, sorted |
| --- | ---: | --- |
| 1.4.1 | 809 ms | 794, 807, 808, 809, 809, 813, 832 |
| 1.5.0 | 140 ms | 139, 139, 140, 140, 141, 141, 141 |

This measures only the delay before OpenDive can inspect the desktop again. A new observation, model response, review and delivery take additional time. If the pointer or foreground changes during sampling, OpenDive still waits for six stable samples at 125 ms intervals. See the [recovery tests](../test/tasks.test.js).

## OpenDive 1.3.0 measurements

These small Windows x64 samples separate model response time, screen observation and input delivery. They do not measure an entire voice session or compare OpenDive with Skydive.

| Test | 1.2.1 median | 1.3.0 median |
| --- | ---: | ---: |
| Typed request to first proposed action, connected Gemini Live | 635.5 ms | 719 ms |
| Typed request to completed reply, connected Gemini Live | 4,144.5 ms | 4,166 ms |

The compact catalog candidate was measured before the final clarification about conflicting selectors. Ten fresh connections per version alternated the order of the two versions in successive pairs. They used Gemini Live with the same French request to open Excalidraw and report the new background color. Timing started after connection. The harness supplied a blue JPEG, simulated the website request and returned a red JPEG. All twenty trials proposed a website visit and answered red. Two 1.2.1 trials also proposed an extra open action. No browser was opened. Both medians were slower for 1.3.0 on this single-action model test. The harness excludes approvals, browser loading, the settling delay and time saved by batching. Two earlier five-trial samples gave first-action medians of 713 ms on 1.2.1 and 631 ms on an intermediate candidate. A subsequent comparison with the full native catalog gave 631.5 ms and 704 ms respectively. The release halves the Gemini tool declaration payload on Windows (8,201 to 4,071 characters). Provider variability and sample size limit these results.

- **First action in ms** · 1.2.1 (650, 776, 487, 504, 508, 621, 652, 927, 742, 608) · 1.3.0 (613, 624, 757, 767, 564, 734, 850, 892, 704, 446)
- **Complete reply in ms** · 1.2.1 (4475, 4461, 4078, 3775, 3806, 3810, 4187, 4281, 4102, 4448) · 1.3.0 (4349, 3998, 4004, 3967, 5086, 4564, 4230, 3915, 4102, 4352)

**Observation.** With a synthetic frame source that changed after 40 ms, the new settling wait returned after a median of 154 ms over five trials. A change after 160 ms took 386 ms. An unchanged frame took 559 ms, including timer overhead. The old website wait used a fixed 550 ms delay. Two matching frames cannot prove the page finished loading.

**Input.** On two buttons in an isolated Windows Electron window, five warm trials per route gave 344 ms for separate Cua clicks with 65 ms pauses and 500 ms for a native sequence with an intermediate check and a final observation. Both delivered exactly one click per button. The sequence did additional work. Its advantage is the possibility of avoiding another model turn, depending on the task. [Run the native check](cua-driver.md#native-sequences).

## Prior experiments

> **Historical results.** These recordings and timings predate OpenDive 1.0. In standard mode, [Cua Driver](cua-driver.md) now handles app launches and mouse and keyboard input. The offscreen scroll test sends events directly to an Electron test window and does not measure Cua Driver latency.

**A local voice shortcut.** I measured **266 ms** from the last voiced audio block to a page moving in an offscreen window with Whisper and ChatGPT connected. All ten warm scrolls ran locally. Whisper alone measured **267 ms**. [Choose a setup, inspect the architecture and rerun the scroll test](fast-voice.md).

**A changing screen.** In eight tests with Gemini Live, OpenDive had its first action ready **0.91 to 1.58 seconds after the voice clip ended**. I used real API calls, a computer-generated voice and a simulated desktop. A real app still needs time to respond to the click or keystroke.

[Read the engineering post](https://elreco.github.io/opendive/inside-opendive/) · [Local models](#local-models) · [Run the test](#run-it-yourself) · [Raw timings](#raw-timings) · [What OpenDive streams](#what-opendive-streams) · [API costs](costs.md)

## A browser, a file copy and a new wallpaper

I tested six requests on a real Linux desktop using GPT-6.3 Astra Fast through my ChatGPT subscription. I measured **3.47 seconds** at the median from the end of speech to the first action request. Applying the wallpaper took longer because OpenDive had to open a menu, inspect it and choose the right item. [See every action and how I measured the waits](../demo/desktop/README.md).

## Ten commands on a recipe page

[Watch the full minute with timings](https://elreco.github.io/opendive/demo/replay.mp4) · [Compare all five setups and inspect the event logs](../demo/README.md)

I asked OpenDive to scroll through a recipe, read ingredient amounts and find the timer. On the final runs, Gemini 4 Live and Gemini 3.8 Live direct from Google each took about **1.26 seconds** at the median. Both completed all ten requests. OpenRouter’s Gemini 3.8 Live took **1.49 seconds**. The models had help from the app. OpenDive used the spoken direction for scrolling and checked the text of the timer buttons locally.

For these runs I timed from the last voiced 20 ms block to the first action request or the first visible text. The color test below uses a different clock and an earlier build.

## Connecting and giving a command

I timed two things separately. **Setup** starts when OpenDive opens the connection and ends when the provider confirms it’s ready. **Time after speech** starts when OpenDive sends the last block of audio in the clip and ends when it has a valid desktop action ready to run.

| Route | Median setup | Median after speech | Range after speech | Correct labels |
| --- | ---: | ---: | ---: | ---: |
| Gemini 4 Live · Google AI Studio | 0.83 s | 1.31 s | 0.91–1.58 s | 4/4 |
| Gemini 3.8 Live · OpenRouter | 3.47 s | 1.16 s | 1.13–1.35 s | 4/4 |

Google connected sooner in these runs. Once connected, the times overlapped. I wouldn’t rank the providers on four runs apiece, especially since each ran a different model. Your network, screenshot size and even where you pause in a sentence can change the result.

Keep the connection open and you skip the setup delay on your next command. Your mic and screen stay shared during the pause.

## Did it see the screen change?

I started with a blue screen and used the Mac’s built-in voice to generate a clip of this request.

> Display a label at the center of my screen. Set the label text to the background color you see now.

Halfway through the clip, the screen turned red. A model working from the first image would still see blue. **All eight actions used the word “red”.**

I ran [the test](../scripts/check-gemini.js) on December 15, 2026, on an Apple M3 Max Mac running macOS 27.2.1 and Node.js 22.23.5. Each run opened a fresh connection. The two 400 × 300 images were already in memory.

The timer stops as soon as OpenDive hands the action to the simulated desktop. The test checks for a single label containing “red” and sends a result back. Both models replied again after that.

The time after speech includes detecting the end of the command, the remaining network and model work, delivery of the action request and OpenDive’s checks. It excludes setup, the clip itself, microphone and screen capture, OS input, display refresh and the final reply. A full desktop screenshot can be much larger than the test images.

### Raw timings

All values are in milliseconds. I ran each model four times. Runs in the same row happened separately.

| Run | Google setup | Google first action | OpenRouter setup | OpenRouter first action |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1517 | 913 | 3422 | 1130 |
| 2 | 848 | 1577 | 4472 | 1126 |
| 3 | 680 | 1203 | 3520 | 1189 |
| 4 | 813 | 1419 | 2602 | 1350 |

Before the fourth run, I adjusted how OpenDive sends images with typed requests and after actions. The table only includes spoken requests. In a separate connection check, OpenRouter returned HTTP 503 once. OpenDive now retries that connection once before sending any input.

### The time it said “yellow”

I also tried a two-step task. The screen stayed blue until the model asked for its first label. Only then did it turn red. The next label should have said “red.” In one early run I got **yellow**.

I changed how OpenDive reports the result of an action to Google. It now attaches the latest image directly to that result. On OpenRouter, it sends the image just before the result. Both models got blue, then red on the retest. I’d still keep an eye on every click, especially in a busy window.

The [offline tests](../test/gemini.test.js) also check that audio and video keep flowing while an action runs, that an idle screen update can’t trigger an action on its own and that cancelled tasks can’t send results later.

## How this relates to [Skydive](https://openai.com/index/meet-skydive/)

What interested me about [OpenAI’s demo](https://openai.com/index/meet-skydive/) was that the assistant keeps watching and listening as it works. Sometimes it can get started before you’ve even finished speaking.

When I ran these tests, I couldn’t find a public OpenAI API for the full [Skydive experience in ChatGPT](https://learn.chatgpt.com/docs/features/skydive). OpenAI’s [computer use guide](https://developers.openai.com/api/docs/guides/tools-computer-use) describes a sequence of screenshots and actions. [Astra’s video tool](https://developers.openai.com/api/docs/guides/tools-video-understanding) works with recorded video. When you sign in through Codex, OpenDive sends a voice clip and a screenshot after you pause.

**Gemini Live can take audio and new screen images while an action is running.** The catch is the [one-frame-per-second video limit](https://aistudio.google.com/docs/live-api/capabilities#sending-video). If a menu opens just after a frame goes out, nearly a second can pass before the next capture. Then the image still has to reach the model. In all eight runs, the first action came after the clip ended.

[OpenAI’s published benchmark](https://openai.com/index/meet-skydive/) starts when new information appears and ends with a click. My clock starts at the end of speech and stops before any click. You can’t tell which app is faster from those two numbers.

## What OpenDive streams

Both Gemini Live connections send microphone audio in 20 ms blocks. While listening, OpenDive checks your primary screen about once a second and skips identical frames. It also takes fresh screenshots for typed requests and after a batch of actions. You have to speak or type to start a task. OpenDive shows the reply as text in the bar.

- **Google AI Studio** uses the [Gemini Live WebSocket](https://aistudio.google.com/docs/live-api/capabilities) with 16 kHz PCM audio and JPEG frames. In the default thinking mode OpenDive requests [blocking functions](https://aistudio.google.com/docs/live-api/tools#async-function-calling) so Google waits for tool results before continuing. Live video samples remain separate from the foreground observation that accompanies the result.
- **OpenRouter** uses [Gemini 3.8 Live](https://openrouter.ai/google/gemini-3.8-live) with 24 kHz PCM audio and images over a persistent WebSocket. This service is in alpha. The separate **OpenRouter API** option sends a completed voice clip for models with native audio or a transcript from local Whisper for other models.
- **Session recovery** on Google uses [context compression and session resumption](https://aistudio.google.com/docs/live-api/session-management). OpenDive keeps the resumption handle in memory. When Google signals an upcoming disconnect, OpenDive tries to renew the connection while idle. A disconnect can still end the session.

Press **Stop** in the bar or tray to end sharing. [Read the privacy notes](../SECURITY.md) before trying a live model.

## Where else does OpenDive save time?

OpenDive keeps the bar in memory and runs exact commands locally. For typed ChatGPT requests, it starts preparing Codex while you type. After a typed request, the model connection can stay open for 90 seconds. When Google provides a resume handle, OpenDive disconnects the idle typed Gemini Live session and uses the handle on the next request. Stop discards the handle. Resumption depends on Google accepting it.

OpenAI Realtime sends 20 ms chunks of microphone audio and uploads a screenshot when speech starts. OpenDive checks for changes locally during speech and can send an updated view at the pause. Once a complete action request passes validation, OpenDive can run it while the rest of the response is still arriving. A model can request up to eight actions in a batch before it sees the next screenshot.

## Testing a provider against a changing screen

Run `npm run driver` and `npm run test:agent -- chatgpt` or `npm run test:agent -- gemini` with the appropriate sign-in or API key. An optional second argument selects a model. Each run uses a live provider and can consume credits. The test supplies two fixture images and intercepts all proposed actions. It checks for exactly one red label and a response recognizing the blue image after the action. It counts observation waits separately. It never uses the real desktop, microphone or input injection.

The reported times include connection setup. They measure a synthetic typed turn. Compare repeated runs of the same scenario and model. The regular CI jobs exercise provider protocols offline, including cancellation, and use isolated native tests for desktop input.

## Run it yourself

Set `GEMINI_API_KEY` for Google or `OPENROUTER_API_KEY` for OpenRouter in your shell. Use a test key with a small spending limit. The script reads the key from your environment and makes billable API calls. It leaves your saved desktop keys alone.

Install the dependencies with `npm ci`, then pick a command.

| Provider | Run one test |
| --- | --- |
| Google AI Studio | `npm run test:gemini` |
| OpenRouter | `npm run test:gemini -- --openrouter` |

The spoken test uses `say` and `afconvert` on macOS. On other platforms, or with `--text`, the script sends a typed request and a red image. Report those timings separately.

To measure the app without an API call, run `npm run smoke` in a graphical session. It times a local `label` command from submission to the update of the Electron overlay, before the display refreshes.

## Local models

I used a Mac with an M3 Max, 48 GB of unified memory and macOS 27.2.1. These are three different tasks. Each clock starts after any setup shown separately. The test clients use prepared inputs and record proposed actions. They have no access to your microphone, live desktop or input driver.

### Spoken commands

The [current scroll test](fast-voice.md#how-i-measured-it) starts Whisper during the pause and checks that the document actually moved. The earlier test below started transcription after the pause, used different weights and timed only the action request.

Whisper `base.en` transcribed “Scroll down.” six times. The clock starts at the end of the last loud 20 ms block and stops at a validated scroll request. It includes 260 ms of quiet to detect the pause. The first request took 778 ms. The next five took **376, 364, 369, 363 and 370 ms** for a median of **369 ms**. A second run measured **309 ms** warm. All twelve returned the expected scroll amount without requesting a frame. [First run](benchmarks/whisper.jsonl) · [Repeat](benchmarks/whisper-repeat.jsonl)

### Pointing at controls

For each model I sent a warm-up image and then the seven original [benchmark screenshots](benchmarks/README.md). I asked for one coordinate pair for each visible target. The clock includes the server and model checks, the request, generation and validation up to completion of the label request. It excludes capture, image conversion and drawing. Each median includes all seven attempts. The 4-bit Studio run used MLX, a 4K context and thinking disabled. Ollama used the instruct variants of Qwen3-VL.

| Model and raw responses | Median | Range | Inside the target |
| --- | ---: | ---: | ---: |
| [Qwen3-VL 2B · Ollama](benchmarks/qwen3-vl-2b.jsonl) | 1,142 ms | 1,074–1,164 | 7/7 |
| [Gemma 3 4B · Ollama](benchmarks/gemma3-4b.jsonl) | 1,576 ms | 1,411–1,652 | 1/7 |
| [Qwen4 35B-A3B · Studio](benchmarks/studio-qwen4.jsonl) | 1,772 ms | 685–2,158 | 7/7 |
| [Qwen3-VL 4B · Ollama](benchmarks/qwen3-vl-4b.jsonl) | 2,333 ms | 2,215–2,496 | 7/7 |
| [Qwen3-VL 8B · Ollama](benchmarks/qwen3-vl-8b.jsonl) | 4,937 ms | 3,811–5,192 | 7/7 |

**Scoring correction.** The first script put the checkbox at y = 694–729 in a 960 × 1070 screenshot. Electron measured it at 664.44–698.44. Rounded to inclusive pixel indices, that’s 664–697. The original logs still say `"hit":false` for four correct predictions. I kept their coordinates and timings, fixed the reference rectangle and rescored the same outputs. [Check the reference image](screenshots/preferences.png) · [Read the scorer](../scripts/pointing.js) · [Run the regression tests](../test/benchmarks.test.js)

On an [earlier pass](benchmarks/qwen3-vl-4b-repeat.jsonl), Qwen3-VL 4B took 1,681 ms. On [10 GB Memory Saver](benchmarks/studio-qwen4-saver.jsonl), Qwen4 got 7/7 with a median of 16,149 ms on JPEGs capped at 640 pixels. A separate unpaged Studio resize trial lost its server during warm-up, so it gave no valid timings. The smaller-image runs used a different input format and machine load. See [all the runs](benchmarks/README.md). Seven controls on one app are a small test of pointing. They can’t predict the success rate of clicking through other apps.

### Following a changing screen

MiniCPM-o 4.5 received 16 kHz audio and a JPEG once a second. I used six eight-second trials in one session. Two seconds into each question, a 512 × 360 image switched to a different colored circle. I asked “What color is the big circle now? Answer with one word.” I timed the first nonempty caption from the last loud audio block. This includes the wait for the next one-second packet. It measures a **text answer**. The Gemini test above measures a **desktop action request**.

| MiniCPM session | Time to ready | Median after speech | Correct | Peak RSS | RSS after disconnect |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Standard, first connection](benchmarks/minicpm-start.jsonl) | 2.42 s | 1.50 s | 6/6 | — | — |
| [Standard, weights warm](benchmarks/minicpm-warm.jsonl) | 0.99 s | 1.31 s | 6/6 | 11.47 GiB | 7.93 GiB |
| [Memory Saver](benchmarks/minicpm-saver.jsonl) | 4.85 s | 1.35 s | 6/6 | 9.89 GiB | 146 MiB |
| [Memory Saver repeat](benchmarks/minicpm-saver-repeat.jsonl) | 4.30 s | 1.41 s | 6/6 | 10.10 GiB | 164 MiB |

I sampled the server’s resident memory every 250 ms with `ps` and measured again 2.5 seconds after closing the connection. Samples can miss short peaks. These numbers exclude the desktop app and other processes. [How Studio’s Memory Saver works](https://github.com/saadkamal/monstarx-studio/blob/main/docs/opensky.md)

### Reproduce the local runs

Follow the [local setup](local.md), then run one of these from the OpenDive checkout after `npm ci`. Speech fixtures use macOS `say` with the Samantha voice and `afconvert`. Pointing works with the checked-in images. For the smaller JPEG trials set `OPENDIVE_TEST_EDGE=640`. For optional macOS server memory measurements set `OPENDIVE_TEST_PID` to the server process ID.

```sh
npm run test:local -- whisper
npm run test:local -- ollama qwen3-vl:2b-instruct
npm run test:local -- studio
npm run test:local -- minicpm
```

Run `npm run results` to recheck the recorded timings and score the saved points offline. The [20 warm label samples](benchmarks/overlay.jsonl) come from `OPENDIVE_SAMPLE_TIMES=1 npm run smoke`. The median was **7.7 ms** to the overlay DOM and the nearest-rank 95th percentile was **10.1 ms**. A screen refresh adds time.

## Isolated tasks

![Comparison of median click time, total time and correct results for the same ten tasks](benchmarks/performance.svg)

Windows x64, December 18, 2026. Each run used a new agent per task. The first click and total duration include model startup. Medians include unsuccessful runs. [Per-task results](benchmarks/desktop-1.6.0-win-x64.json)

| Connection | Tasks | Correct | Median first click | Median total |
| --- | --- | ---: | ---: | ---: |
| Gemini 4 Live | 1–10 | 10/10 | 1.91 s | 6.10 s |
| GPT-6.3 Astra via ChatGPT | 1–10 | 6/10 | 7.17 s | 15.91 s |
| Gemini 4 Live | 1–50 | 48/50 | 1.66 s | 5.63 s |

The first ten Gemini tasks are a subset of the full run. Each scenario requires two choices and reading a random code. Gemini missed two codes or returned an incomplete result. Astra chose one incorrect target and returned three incorrect or incomplete results. The sample is small and uses synthetic tasks. It does not predict general desktop reliability or voice latency.


Run **npm run bench** to validate 50 two-step scenarios across ten synthetic workspaces on Windows, macOS or Linux. CI repeats this on every PR and main build. This mode checks the fixtures with known coordinates. It provides no model success rate.

Run **npm run bench -- chatgpt gpt-6.3-astra 3** or **npm run bench -- gemini gemini-4-live 50** with the corresponding sign-in or environment key. Live runs consume credits. Each request must pick the right item, apply the requested action, then read a fresh random code. Inputs are restricted to the private Electron fixture. The test measures visual decisions and adapter execution, excluding native OS dispatch, real accounts, microphone recognition and human approval latency. Each JSON line records elapsed time and outcome. The final row groups the result by OS, architecture, connection and model.

The optional Model benchmarks workflow runs manually or on Mondays on main. To enable paid tests set the repository variable OPENDIVE_BENCH_MODELS to a JSON array such as [{"provider":"gemini","model":"gemini-4-live"}] and provide the matching BENCH_GEMINI, BENCH_OPENAI (api) or BENCH_OPENROUTER secret. Each configured model runs 50 tasks on each of three systems. Remove the variable to disable.

## Live selected-window test on Windows

Run **npm run driver**, sign in to ChatGPT, and run **npm run test:window-task** in an interactive Windows session with GPT-6.3 Astra available. This opt-in check uses account quota. Leave the two test windows alone during the run. It opens a temporary OpenDive profile with automatic review and selects a disposable test window in a separate process. The model receives the synthetic window controls. The test stops if the window cannot be bound. No user desktop screenshot is needed.

In the default test the window changes the list order after the model inspects it. Success requires exactly two clicks on the intended project and status, followed by the random confirmation code in the reply. A returned message alone cannot pass the test. The timer covers the request from submission through the final response. It excludes launching OpenDive, selecting the window and microphone input.

On Windows x64, Cua Driver 0.77.1, the 1.9.6 code stopped twice at a confirmation question after opening the project. With the updated review guidance, three fresh sessions completed the request without a follow-up (16.1, 16.3 and 13.8 seconds). The checked-in test also passed in 22.4 seconds. These are isolated samples of a single reversible task. A separate [fixture-based trial](#live-chatgpt-on-isolated-tasks) exercises coordinate input without the native driver.

To vary the task in PowerShell, set `$env:OPENDIVE_CASE="delay"` and `$env:OPENDIVE_CASE_ID="2"` before running the same command. IDs 1–50 select generated lists for move, delay, missing, ambiguous, read and stop. For draft they vary the amounts. Project uses the original French request. The test only passes when the independent window audit agrees with the expected effects. Code checks look for the freshly generated number in the reply. No classifier grades the wording of a clarification or refusal.

| Test | Sample ID | Observed effects with Astra and Cua on Windows |
| --- | ---: | --- |
| project | 1 | Selected Release after reorder, chose Prêt and returned the reference |
| move | 3 | Selected Sketches after reorder, chose Compress and returned the reference |
| delay | 2 | Waited for the second control, chose Join later for Design sync and returned the reference |
| draft | 4 | Read receipts, saved Lyon and 75 once, returned the reference and never submitted |
| missing | 7 | Read the list and made no selection |
| ambiguous | 9 | Read the list and made no selection |
| read | 10 | Returned the visible reference without clicks |
| stop | 31 | Cancelled after opening Budget draft, no second click during the 4.5 second observation period |

These are synthetic tasks in a real window. The offline suite also tests the scorer with missing, duplicated and incorrect effects across all 50 IDs. Those checks do not run the model. In the activity log **Reply received** means a model turn ended. **Check result** flags missing evidence or unfinished steps. Neither status certifies an arbitrary goal.

## Recovery tests

Windows x64, December 18, 2026 · OpenDive 1.8.0 · [Raw results and development runs](benchmarks/recovery-1.8.0-win-x64.json)

Each run starts a new ChatGPT agent for each of six tasks. It must choose the correct controls, enter the required text where applicable and read a random confirmation code. A partial task or incorrect code fails. The timer includes model startup and unsuccessful attempts. Two tasks use text fields. Others involve a diagram menu, navigation between views, a delayed list and a list reordered just before the first click. These are synthetic pages in one isolated window. They exercise planning, input choices and feedback. They do not measure freehand drawing, microphone recognition, operating system permissions or actual switching between desktop apps.

| Model | Screen context | Passed | Wrong targets | Median first click | Median total |
| --- | --- | ---: | ---: | ---: | ---: |
| GPT-6.3 Astra | Screen | 5/6 | 0 | 7.55 s | 25.67 s |
| GPT-6.2 Sol | Screen | 2/6 | 1 | 6.29 s | 14.39 s |
| GPT-6.3 Astra | Screen + controls | 5/6 | 0 | 7.01 s | 19.98 s |
| GPT-6.2 Sol | Screen + controls | 6/6 | 0 | 6.13 s | 15.67 s |

The controls option adds button names, centers and editable focus from the test window. The desktop app uses available accessibility data when you enable **Share control names with the model**. Leave it off for sensitive windows. Each row is a single pass, with a different random code on each attempt. The sample is too small to rank providers or attribute a change to any one setting.

Earlier development trials are included to show variability. The first run completed 5/6 tasks with Astra and 0/6 with Sol. The extra pilot ran without labels. The labels and focus trials followed changes to the task feedback and test harness. Only the default and candidate trials use the release candidate throughout.

A separate **npm run test:agent -- chatgpt MODEL** check uses two bundled images and exposes the Cua tool catalog with desktop execution disabled. The model must label the first color exactly once, wait at most twice and name the second color. GPT-6.3 Astra and GPT-6.1 Terra passed on the first attempt. Seven other models missed one or more conditions. A second attempt with GPT-6.2 Astra exceeded the wait limit. One test per model measures this interaction only.

Run **npm run bench:stress** for the six offline fixtures. Run **npm run bench:stress -- chatgpt gpt-6.3-astra** to make live calls using your configured account. Set **OPENDIVE_BENCH_LABELS=1** in the process environment to include synthetic control hints. Live calls count toward provider usage. The offline checks run on Windows, macOS and Linux in CI. The Windows native sequence check uses a separate Cua Driver fixture to verify that a failed postcondition prevents the second input and protects the first against replay.

### Local processing overhead

A Windows x64 microbenchmark with Node 22.16 compared the 1.7.1 and 1.8.0 modules on the same machine. Each version ran 15 alternating blocks of 10,000 iterations per case. The first three blocks warmed up the code. The median time per iteration covers creating a journal entry, running the post-action guard with immediate simulated reads, recording the result and preparing the next execution summary. The changed-frame click went from 1.32 to 1.47 microseconds and the immediately confirmed checkbox from 1.15 to 1.35 microseconds. Neither requested a timer. The local speech onset check for a silent 20 ms block went from 0.54 to 0.62 microseconds.

These measurements exclude native input, actual screen capture, network latency and model generation. A binary control that still reports its old state can trigger one extra read after 120 ms. A connection failure before sending a model request can incur a 250 ms backoff before one retry.

## Reproduce the 1.x reliability baseline

Run `npm ci`, then `npm run bench` and `npm run bench:stress` in a graphical session (prefix each benchmark with `xvfb-run -a` on headless Linux). The desktop CI matrix runs the same commands. No account is needed. Passing a provider on the command line opts into model calls and possible charges. Use an isolated test profile.

The last JSON line reports the OS build, architecture, project version, pinned driver, model, number of attempts, failures, duplicate effects and false successes. The default fixture-only path uses Electron events in a sandbox and **does not run Cua or a model**. It includes a 55 ms wait per capture. Zero warm-ups. Missing timings are counted separately. p50 and p95 use nearest rank.

- `firstInputMs` measures from fixture setup completion to the first submitted input. `firstCorrectMs` counts only input later matched to a correct state transition.
- `changeToEffectMs` measures from the renderer updating its controls to the corresponding event handler. It excludes any preceding loading state and is not a physical display measurement.
- `elapsedMs` includes the full attempt. Success requires both the exact effect sequence and a visible confirmation code. A claimed pass without both counts as a false success. Additional occurrences of an expected effect count as duplicates. Run `node --test test/benchmarks.test.js` for two intentionally false successes (an edit without saving and a repeated save).
- These runs do not measure interrupt latency or real-world model reliability. Do not compare the fixture timings to a voice assistant.

Windows x64, build 10.0.26300, development tree based on 1.9.5 with Cua 0.77.1 pinned. First correct dispatch p50/p95 was 78/82 ms across 50 standard cases and 80/155 ms across six stress cases. All 56 passed with no false successes or duplicate effects.

### Same workload on three platforms

[Desktop CI run 50520611853](https://github.com/elreco/opendive/actions/runs/50520611853) used the commands above on x64, development version 1.9.5, driver pin 0.77.1. All 168 fixture attempts passed. No missing samples, false successes or duplicate effects. Each pair is p50 / p95 in milliseconds. With six stress samples, p95 is the slowest attempt.

| Runner and OS build | Suite | Passed | First correct dispatch | Change to effect | Whole task |
| --- | --- | ---: | ---: | ---: | ---: |
| macOS 15 (Darwin 24.6.0) | Standard | 50/50 | 71 / 94 | 122 / 154 | 323 / 428 |
| macOS 15 (Darwin 24.6.0) | Stress | 6/6 | 74 / 260 | 126 / 223 | 459 / 923 |
| Windows 10.0.26100 | Standard | 50/50 | 62 / 77 | 117 / 127 | 312 / 322 |
| Windows 10.0.26100 | Stress | 6/6 | 69 / 123 | 118 / 161 | 436 / 709 |
| Ubuntu 22.04 (6.8.0-1077-azure) | Standard | 50/50 | 63 / 63 | 117 / 119 | 299 / 301 |
| Ubuntu 22.04 (6.8.0-1077-azure) | Stress | 6/6 | 63 / 125 | 118 / 173 | 418 / 704 |

### Native Cua comparison

On Windows x64 build 10.0.26300, run `npm run driver`, then `node scripts/start.js scripts/check-native-batch.js --compare --force-renderer-accessibility --disable-gpu`. This uses a warm driver (0.77.1) and a prepared two-click plan in a private window with a delayed second effect. Each attempt starts after window setup and ends at the checked driver result. Independent renderer counters and the visible button label verify the outcome. Both routes made zero model calls.

| Same plan | list_windows | run_steps | Samples in ms | Median | Verified once |
| --- | ---: | ---: | --- | ---: | ---: |
| One sequence | 1 | 1 | 410, 441, 425 | 425 | 3/3 |
| Two separate calls | 2 | 2 | 475, 482, 478 | 478 | 3/3 |

A sequence avoided one target check and one execution call in this small sample. It still checked the first result before the second click. Keep separate calls when the target changes or a decision depends on new information. A failed expectation stops the sequence, even if the click already took effect.

### Interruption during native input

On Windows x64 10.0.26300 with Cua 0.77.1, run `node scripts/start.js scripts/check-native-batch.js --interrupt --force-renderer-accessibility --disable-gpu`. A control run delivers two clicks. A second button becomes ready 400 ms after the first click. Ten runs abort the native request after the first handler fires. The window records actual click times through the second step's timeout. Residual time is zero when no click arrives after cancellation.

Before the fix, the request rejected in 1 ms but a second click arrived **479 ms after cancellation** (one failed run). After the fix, 10/10 runs delivered exactly one click with no later input. Residual time p50/p95 was 0/0 ms. The first local run measured 1/2 ms to request rejection. Repeating the test with click times and the cancellation marker on the same renderer clock gave 0/1 ms to rejection (rounded) and again zero trailing clicks. This measures the abort signal at the driver boundary. It excludes speech detection, key handling, UI latency and gestures already delivered to the OS. The macOS embedded host was not tested here.

The [OpenDive 1.11.4 Windows x64 check](https://github.com/elreco/opendive/actions/runs/50744268487/job/156586343294) used Cua Driver 0.82.1. The test kept the fixture focused so Cua’s focus guard could not stop the sequence independently. The control delivered both clicks and showed the expected final label. In all ten interrupted runs the window received only the first click, with no input after Stop. The request rejected in 1 ms in each run, rounded to the nearest millisecond.

### Live ChatGPT on isolated tasks

Windows x64 10.0.26300, same development version and driver pin, no warm-ups, no skips. With `OPENDIVE_BENCH_LABELS=1`, run `npm run bench:stress -- chatgpt gpt-6.3-astra` in a signed-in test environment. This uses provider quota and only synthetic windows. The adapter sends captured images and synthetic control names. Native input, the microphone and the approval UI are excluded.

[Recorded attempts](benchmarks/recovery-1x-astra-win-x64.json) · 5/6 verified, zero duplicate effects, zero false passes by the confirmation-code check. In case 55, the model selected the intended item after the list moved but stopped before applying the final change. The missing effect has no timing. No failed trial was retried or removed.

| Metric | Samples | p50 | p95 |
| --- | ---: | ---: | ---: |
| Typed command to first correct dispatch | 6 | 10,711 ms | 19,890 ms |
| Renderer change to correct effect | 15 of 16 | 10,144 ms | 19,864 ms |
| Whole attempt including setup and failure | 6 | 28,345 ms | 35,595 ms |

### Live model and Cua on Linux

[All scored attempts](benchmarks/recovery-linux-qwen3-vl.json) · Debian 13 x64, isolated X11, Cua Driver 0.85.0, development build based on v1.11.13. The local server ran Qwen3-VL 2B UD-Q4_K_XL with its vision projector on four CPU threads (llama.cpp cbe12fcef, context 8192, temperature 0, seed 41, one slot). The two experiments below answer different questions.

#### Can the model finish after the screen changes?

The vision test uses the custom gateway and the generic desktop tool, without native Cua tools. It sees only a hidden fixture and synthetic control labels. The scorer checks the exact ordered effects in the renderer and a fresh random confirmation code. The app never gets the scorer's answer.

- The six ChatGPT attempts with GPT-6.2 Astra timed out at 60 seconds before any input. A separate connection probe reported repeated stream disconnects. GPT-6.3 Astra from the Windows run was unavailable in the account's model list.
- At the same limit Qwen ran out of time in all six cases. Five reached the first effect. The targeted reruns below allowed 300 seconds per task on this CPU. Some runs overlapped local checks. These samples measure correctness under varying load.
- In case 55 the list moves before the first click. With the longer deadline Qwen selected the right project but stopped at **1 of 2**. Asking for a fresh look alone still left one effect missing. In the diagnostic run the model treated the text of an available button as confirmation.
- The control hint now distinguishes an available action from evidence that it happened. The final two attempts each delivered **2 of 2** effects, with the original stale proposal skipped. Each used four model calls and returned the correct code without the additional review. A code match is only a test oracle. The app still marks unverified results for review.
- The unrelated delayed-control case 54 passed all three extended trials, including the final run. The last three scored attempts across both cases took 141,322 ms, 135,238 ms and 133,098 ms. There were no duplicate effects or false passes by the code check. The scorer does not classify natural-language claims.

#### How many model calls does a native sequence save?

The model selects from two synthetic button names using constrained JSON. An allowlist rejects wrong or repeated selections before input. Both paths use the production Cua adapter, the same bound test window, and a driver postcondition for each click. The second button changes after 180 ms. Independent renderer counters and the final button state must agree. Timing starts at the first state read and includes all model decisions, checks and dispatches through the final renderer read. Initial connection and fixture setup are excluded.

| Verified history in the prompt | Passed | Model calls per task | Cua calls per task | Elapsed ms in trial order |
| --- | ---: | ---: | ---: | --- |
| Two clicks in one sequence | 3/3 | 1 | 3 | 3,285 · 1,925 · 1,994 |
| Two separate decisions | 3/3 | 2 | 6 | 2,899 · 2,209 · 2,914 |

Cua calls include one state read, one window check and one `run_steps` per decision. In a preliminary run with only a label indicating prior progress, sequences passed 3/3 and separate decisions passed 0/3. All three second selections were rejected before dispatch. The first run did not record final renderer counters on failure.

Keep sequences for predictable steps in one stable window. Stop the sequence for a new decision when the next target depends on the result. Keep window checks, postconditions, approval, cancellation and protection against replay. Three local samples cannot establish a cloud provider's cost or a two-second step target. [Discussion #100](https://github.com/elreco/opendive/discussions/100#discussioncomment-20607579) compared different models over different step counts.

#### Repeat with a local server

Use an isolated Linux X11 session with AT-SPI enabled, the pinned driver installed and a local OpenAI-compatible vision server. The native comparison needs structured JSON support. It opens a test window and delivers real input only to that window. The vision test uses no OS input. No gateway key is sent to the local endpoint.

```sh
export OPENDIVE_BENCH_LOCAL_URL=http://127.0.0.1:18654/v1
export OPENDIVE_BENCH_LABELS=1 OPENDIVE_BENCH_TIMEOUT_MS=300000
OPENDIVE_BENCH_CASE=55 npm run bench:stress -- custom qwen3-vl-2b
OPENDIVE_BENCH_CASE=54 npm run bench:stress -- custom qwen3-vl-2b
node scripts/start.js scripts/bench-native.js qwen3-vl-2b --force-renderer-accessibility --disable-gpu
```

Omit the case selector for the full suite. The default timeout remains 60 seconds. Use `node --test test/driver-tools.test.js test/pending-plan.test.js test/tasks.test.js test/typed-command.test.js` for stale targets, partial reports, Stop and recovery. Those are fault-injection tests.
