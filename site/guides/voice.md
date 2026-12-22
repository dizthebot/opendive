Which voice connection should I use?
Gemini Live, ChatGPT or local voice control? | OpenDive
Compare voice input, spoken replies, screen sharing and provider costs in OpenDive. Fix silent replies and choose a connection for your desktop.

Choose **Gemini Live** for a changing screen, **ChatGPT via Codex** to use an eligible existing account, or **Ollama with Whisper** to work offline after setup. OpenDive is free. External providers can charge for model, audio and image usage.

Changing voice providers changes how speech is processed. In standard mode [Cua Driver](../desktop-control/) still performs the clicks, scrolling and typing.

## How do I use GPT-Live 1.2 with ChatGPT?

Choose ChatGPT in **Connection**. In **Voice & language**, enable **GPT-Live 1.2** and enter an OpenAI API key. Live requires separate API billing. This preview shares the key slot with OpenAI Realtime. Start voice manually to stream your microphone and full main screen to OpenAI over [WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live). Muting keeps video on. Stop or Esc ends sharing. Background windows and portal capture are unavailable in this mode.

Watch [a recorded Drive session with GPT-Live 1.2](../../demo/funnel/). OpenDive turns four rows from Google Sheets into a diagram on excalidraw.com. Select **Drive** before starting voice to let Cua Driver click and type. For temporary on-screen instructions, choose **Guide**.

The AI voice can answer questions about the screen. [Delegated requests](https://developers.openai.com/api/docs/guides/live-delegation) send transcribed instructions to your ChatGPT desktop agent. It can take its own screenshots. Confirm reviews on screen. If you speak during a delegated request, the new words can interrupt pending work. Previously dispatched input can still take effect. ChatGPT can receive the previous exchange for up to 30 seconds to help resolve follow-up questions.

**Remember what I point to** is off by default. When enabled, ChatGPT may also receive one earlier image from the existing video, near the first spoken words. The agent checks the current screen before acting.

## How do I talk from another app?

Hold **Hold to talk** in the companion or enable **Ctrl + Shift + Space** in **Settings → Voice & language** on Windows or macOS. Release to mute the microphone. Screen sharing continues until you press **Stop**.

## How do I choose a model?

Open **Settings → Connection**. Long catalogs start with six suggestions, including your saved model when available. Choose **All compatible** for the rest. OpenDive checks declared capabilities such as vision, tools and audio where the provider supplies them. A custom endpoint still needs a compatible model. Try “Point to the search box” in a test window before enabling input.

If you use ChatGPT and Whisper is unavailable, **Help me choose** can suggest an audio-capable model on your account. Review where audio will go before you turn on the microphone.

## Can I use Claude?

Choose **OpenRouter API**, **Vercel AI Gateway** or **TrustedRouter API** in **Settings → Connection**. Add the gateway’s API key, then select an available Claude model that supports images and tools. Look under **All compatible** if the model is missing from the suggestions. The gateway bills usage separately. OpenDive does not use a Claude Pro or Max login.

Start with a typed request. For voice input with Claude, start [local Whisper](../offline/) and refresh the connection. Look for **Whisper ready**. OpenDive 1.7 and later supports this on all three gateways. Your recording stays on your computer. The gateway and model provider receive the transcript and any shared screenshots. OpenRouter models marked **Voice input** receive audio directly instead.

## Can I pause mid-sentence?

With local Whisper, you might say “Draft a reply”, take a breath and add “for Friday”. If you resume while the first part is still being transcribed, OpenDive 1.11.6 joins the parts into one request. It can combine up to four clips.

OpenDive doesn't wait longer before sending a short command. If the first part has already been sent, the next part starts a separate request. The same pause can give different results depending on how quickly your computer transcribes the audio.

If a clip is empty or there are too many clips, repeat the full request. **Stop**, a typed request or an approval prompt clears pending speech. Once an action starts, new speech interrupts it as usual. Live audio services handle pauses separately.

## Can I change a request while it runs?

On Gemini Live, OpenRouter Live and OpenAI Realtime, sustained microphone input can interrupt pending work locally while the provider processes the next phrase. A click that already reached an app can still take effect. For a reliable stop, use **Stop**.

With local Whisper, try “Actually, use the other window” or “Non, plutôt la deuxième fenêtre” during an active task. OpenDive can attach the previous goal and action names to that correction once, for up to 30 seconds. Only the final transcript is used.

## What does each provider receive?

| Connection | Data path | Spoken replies |
| --- | --- | --- |
| Gemini Live through Google or OpenRouter | Audio and primary-screen updates while listening, including during silence | On by default |
| OpenAI Realtime API | Live audio, prompts and selected screen images | On by default |
| ChatGPT via Codex | Prompts, selected screenshots and voice clips by default. Local Whisper can replace clips with transcripts. | On-device voice by default |
| Ollama with Whisper | Speech and vision on your own machine with local servers | On-device voice by default |
| MiniCPM Live | Audio and repeated screen images to a local Studio server | On-device voice by default |

## Does Astra stream my screen?

The [Codex model list](https://developers.openai.com/codex/app-server) tells OpenDive which models accept audio clips. The **Voice input** label refers to your microphone. ChatGPT via Codex uses screenshots with requests and action results. An audio-capable model can still use snapshots.

For a changing screen, Gemini Live sends updates about once a second during voice sessions and skips identical background frames. MiniCPM sends images to a local server for read-only answers. **Live screen** stays visible when you mute the microphone. **Stop** ends sharing.

Use the chevron to minimize the bar and click the label to type again. With the bar focused, Ctrl+D (⌘D on Mac) starts voice or toggles the microphone. You can also use the waveform button.

## What do the voice settings change?

Whisper converts speech into text. A text model can still answer aloud. Choose **Settings → Voice & language → Reply engine** and an installed system voice. To use a cloud voice, first connect Google or the OpenAI API with its own API key. Select the reader for the connection you want. It receives up to 3,000 characters of each final answer, which can include private text, and can incur separate charges. Keep the system voice for offline use.

For Live connections, the model generates the reply audio. Its voice setting changes how it sounds. The microphone indicator reads five frequency bands from the same input stream and settles when the room is quiet.

## Why can OpenDive hear me but not speak?

1. Check the connection name. A ChatGPT sign-in and the OpenAI Realtime API are separate connections.
2. For connections with a playback switch, check **Settings → Voice & language → Speak replies**. GPT-Live sends its own audio over WebRTC. Playback is on by default unless you turned it off. A provider may bill for audio. Select a voice for direct Gemini Live or OpenAI Realtime. OpenRouter Live uses its default voice.
3. Check your audio output. Start listening and ask a question that needs a model response, such as “What is the heading on this page?” A built-in command can finish with just text feedback.
4. Press **Stop** in the bar or tray to end playback and sharing.

## What can I do for free?

[Built-in commands](../commands/) work without a hosted model. [Local vision and speech](../offline/) have no per-request API charge. They use your computer’s memory, storage and processing power. Hosted services have their own limits and prices. Check the [cost examples and assumptions](https://github.com/elreco/opendive/blob/main/docs/costs.md) against your provider’s current rates.

[Privacy and AI reporting](../../privacy/) · [All supported connections](https://github.com/elreco/opendive#choose-a-connection)
