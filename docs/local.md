# Run OpenDive locally

In standard mode, the bundled [Cua Driver](cua-driver.md) handles desktop input and app launches. Local models interpret speech or screen content. They do not replace the driver.

If you want to say “scroll down” or point to a button without a cloud account, start with **Ollama and Whisper**. If you already use [MonstarX Studio](https://github.com/saadkamal/monstarx-studio), load a vision model there and skip Ollama. On Apple silicon you can also serve one with **Rapid-MLX** and connect through the OpenAI-compatible API. For live questions about a changing screen, try **MiniCPM Live**.

Once the models are downloaded, all of these routes can run with the internet disconnected. There’s no API key or per-minute charge. The local servers run separately from OpenDive. Choose one route and follow its setup below.

## Ollama

1. Install [Ollama](https://ollama.com/download), disable its cloud features and start it. Keep the server on this computer.
2. Run `ollama pull qwen3-vl:2b-instruct`. This was the quickest model in my [pointing test](latency.md#local-models).
3. Open **Settings → Connection** in OpenDive. Select **Ollama**, choose the installed model, and save. Try `point to the mute button` while the call controls are visible. This phrasing draws a label. It won’t click a guessed coordinate.

OpenDive checks the model’s local metadata and vision support before sending an image. A text-only model, a cloud tag or an alias that points to a remote model won’t work. For speech, add Whisper below.

I’d try [Qwen3-VL 2B Instruct](https://ollama.com/library/qwen3-vl:2b-instruct) first. It placed the marker inside all seven controls in my [screenshot test](latency.md#pointing-at-controls). [4B Instruct](https://ollama.com/library/qwen3-vl:4b-instruct) matched that result and took longer. Gemma 3 4B found one of seven. Check the labels in your own apps before asking a model to click. These results cover seven images and say little about longer tasks.

## MonstarX Studio

1. Open [MonstarX Studio](https://github.com/saadkamal/monstarx-studio) on Mac or Windows. Load a model that accepts pictures. I tested **Qwen4 35B-A3B 4-bit** on Apple silicon. Leave network sharing off.
2. Keep the local API on port `8080`. In OpenDive choose **MonstarX Studio** and refresh the list. Check that you see the model you loaded. If you change models in Studio, refresh here too.
3. Save and try `highlight the Save button`. For a first test, use a window with sample data.

For fast responses, keep Qwen4 in memory if it fits. In the latest Studio source the 10 GB Memory Saver preset can also read screenshots with compatible Qwen4 weights. It was much slower on my Mac. The 5 GB preset is for text. With Studio 0.6.0, switch Memory Saver off for images.

## Rapid-MLX

1. On a Mac with Apple silicon, install [Rapid-MLX](https://github.com/raullenchai/Rapid-MLX) with `pip install rapid-mlx` and run `rapid-mlx --no-telemetry serve qwen3.5-4b-4bit --port 8000`. Official Rapid-MLX builds send anonymous usage metadata by default; `--no-telemetry` turns that off for this run only, without changing your saved preference, so screenshots and requests stay on your Mac. This Qwen3.5 model reads screenshots and returns tool calls. With `--port` set, the server exits instead of moving to another port when 8000 is busy, so check that startup succeeded and that `http://127.0.0.1:8000/v1/models` lists the model before you continue. If you pick another port, use it in the base URL and the models URL below.
2. In OpenDive open **Settings → Connection** and choose **OpenAI-compatible API**. Set the base URL to `http://127.0.0.1:8000/v1` and the model to `mlx-community/Qwen3.5-4B-MLX-4bit`, the ID listed at `http://127.0.0.1:8000/v1/models`. Leave the key blank.
3. Save and try `highlight the Save button`. For a first test, use a window with sample data.

## Follow-up questions about the conversation

After an answer, try “What did I just ask?” or “No, I meant the second suggestion. Why is it faster?” In English, OpenDive can answer explicit questions about the conversation and corrections using the recent dialogue without adding a new screenshot or control labels. It keeps up to four exchanges while the same client is open. A question like “Which button is selected?” still uses a fresh screen.

This applies to text in Ollama, MonstarX Studio, Vercel AI Gateway, OpenRouter API, TrustedRouter API and compatible gateways, including speech transcribed locally by Whisper. It does not change live video or native audio connections. The selected provider still receives the question and conversation history.

## Add voice with Whisper

I added two optional servers to the [Studio source tree](https://github.com/saadkamal/monstarx-studio/blob/main/docs/opensky.md). You can run either from a terminal without installing the Studio desktop app. They’re separate from the Studio 0.6.0 downloads. For the setup scripts you’ll need Node.js 22.18+ or 24, CMake, a C++ toolchain, curl and tar. I tested the builds on Apple silicon. The Windows and Linux helper builds still need testing on those platforms.

```sh
git clone https://github.com/saadkamal/monstarx-studio.git
cd monstarx-studio
npm run setup:opensky -- whisper
npm run opensky -- whisper
```

Setup builds whisper.cpp and downloads the multilingual `base` model (148 MB). If you already have `base.en`, stop the server, update the Studio checkout and rerun setup. The English-only file stays on disk. The updated helper uses the multilingual model on the next start.

Start with `base` for faster transcription, especially on a CPU. If Whisper often mishears short commands, try `small` (488 MB). In the [12-command test](benchmarks/whisper.md), `small` matched 10 shortcuts and `base` matched 8. Your microphone, language and hardware can change the result.

To switch, stop the server, run `npm run setup:opensky -- whisper --small`, then restart it with `npm run opensky -- whisper`. Repeat without `--small` to switch back.

Leave the server running. In OpenDive, choose **Settings → Connection** and select Ollama, MonstarX Studio, Vercel AI Gateway, DeepSeek API, TrustedRouter API or OpenAI-compatible API. For OpenRouter API, select a model without the **Voice input** label, such as a compatible Claude model. Models marked **Voice input** receive your audio directly. For ChatGPT, turn on **Use local Whisper for voice** under **Settings → Voice & language**. In **Connection**, click **Refresh** and look for **Whisper ready**. Set **Language** for short requests, or use **Automatic** for language detection. If Whisper has no language code for your choice, use text or a voice provider that understands it.

Allow microphone access and try “scroll down” in a test window. With Ollama and Studio, requests that need vision go to the local model. With Vercel AI Gateway, the transcript and screenshot go to Vercel and the selected provider. With DeepSeek, they go to DeepSeek. With TrustedRouter, they go to TrustedRouter and the model provider. With an [OpenAI-compatible API](../SECURITY.md#custom-gateways), they go to your configured URL.

**If a spoken command feels slow**, try typing the same [built-in command](commands.md) first. A match like “scroll down” runs locally. If Whisper hears different words, OpenDive may ask the vision model instead. With a cloud model, an action and a follow-up check of the updated screen can take two network round trips after transcription.

Whisper can mishear you. A spoken command can click or type as soon as it’s recognized. Stay at the keyboard and use **Stop** to end listening.

If starting voice fails, the bar distinguishes an unreachable Whisper server, a timeout and a service that did not report ready. The `127.0.0.1` address is on your computer, not a download link. Choose **Local setup guide** for installation instructions or **Refresh** to check only Whisper’s `/health` endpoint. Refresh does not start listening or capture your screen. When Whisper is ready, press the microphone to start, or keep typing.

On Windows, if the bar keeps focus when voice starts, OpenDive briefly hides it and shows it again without activating it. If OpenDive cannot confirm that focus returned to the intended window, it pauses before opening the microphone. Select the target window and try again. Returning to the bar during a command still pauses it.

### Using Whisper with a ChatGPT subscription

Sign in through Codex and choose a vision model. With local Whisper enabled, it doesn’t need native audio support. You don’t need Ollama or a local vision model. Save your changes, start listening and try “scroll down”, “a little more” or “new tab”. These commands run locally without sending a screenshot. Try “what does this error mean?” and ChatGPT receives the transcript and screen image. Your usual plan limits apply.

Whisper can start transcribing a short command during the pause at the end. If you continue speaking before the pause ends, OpenDive discards that attempt. Press Escape to stop. If Whisper goes offline, you can still type. Restart the server and click **Refresh** to use voice again. Changing the speech setting clears **Listen automatically on launch** until you choose it again.

[See my setup with Terra and rerun the scroll benchmark](fast-voice.md#run-the-test).

### Optional CPU alternative: Parakeet TDT v3 (sherpa-onnx)

Whisper remains the default local voice option. On computers without a dedicated GPU, you can optionally run a local OpenDive-compatible server using [`sherpa-onnx`](https://github.com/k2-fsa/sherpa-onnx) and NVIDIA's `parakeet-tdt-0.6b-v3-int8` model (25 European languages, including English, French and Portuguese). It uses the same `127.0.0.1:8178` endpoint expected by OpenDive (`OPENDIVE_WHISPER_PORT` overrides the client port).

#### 1. Stock multilingual model

Create a Python environment, install `sherpa-onnx` and `numpy`, and download the stock multilingual checkpoint from the official `sherpa-onnx` releases:

```sh
python -m venv .venv-sherpa
# Linux/macOS: source .venv-sherpa/bin/activate
# Windows:     .venv-sherpa\Scripts\activate
pip install sherpa-onnx numpy

curl -SL -O https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2
tar xvf sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2
```

#### 2. Minimal local server (`parakeet-server.py`)

This server binds strictly to `127.0.0.1` (default port `8178`), exposes `/health` and `/inference`, and leaves transcript logging **off by default** (set `PK_LOG_TRANSCRIPTS=1` only when debugging).

```python
import email
import io
import json
import os
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import numpy as np
import sherpa_onnx

MODEL_DIR = Path(
    os.environ.get("PK_MODEL_DIR", "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8")
)
PORT = int(os.environ.get("PORT", "8178"))
THREADS = int(os.environ.get("PK_THREADS", "6"))
LOG_TRANSCRIPTS = os.environ.get("PK_LOG_TRANSCRIPTS") == "1"

recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
    encoder=str(MODEL_DIR / "encoder.int8.onnx"),
    decoder=str(MODEL_DIR / "decoder.int8.onnx"),
    joiner=str(MODEL_DIR / "joiner.int8.onnx"),
    tokens=str(MODEL_DIR / "tokens.txt"),
    model_type="nemo_transducer",
    num_threads=THREADS,
    provider="cpu",
)
infer_lock = threading.Lock()


def parse_audio(content_type: str, body: bytes) -> bytes | None:
    raw = (
        f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("latin1")
        + body
    )
    msg = email.message_from_bytes(raw)
    if not msg.is_multipart():
        return None
    for part in msg.walk():
        if part.get_param("name", header="Content-Disposition") == "file":
            return part.get_payload(decode=True)
    return None


class Handler(BaseHTTPRequestHandler):
    def send_json(self, code: int, payload: dict) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        if self.path.startswith("/health"):
            self.send_json(200, {"status": "ok", "engine": "sherpa-onnx"})
            return
        self.send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        if not self.path.startswith("/inference"):
            self.send_json(404, {"error": "Not found"})
            return
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length)
        audio_bytes = parse_audio(self.headers.get("Content-Type", ""), body)
        if not audio_bytes:
            self.send_json(400, {"error": "Missing audio file."})
            return
        started = time.perf_counter()
        with wave.open(io.BytesIO(audio_bytes), "rb") as wf:
            sr = wf.getframerate()
            frames = wf.readframes(wf.getnframes())
        audio = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
        with infer_lock:
            stream = recognizer.create_stream()
            stream.accept_waveform(sr, audio)
            recognizer.decode_stream(stream)
            text = stream.result.text.strip()
        ms = round((time.perf_counter() - started) * 1000)
        if LOG_TRANSCRIPTS:
            print(f"[{ms}ms] {text}", flush=True)
        self.send_json(200, {"text": text})

    def log_message(self, format: str, *args) -> None:
        return


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Parakeet server ready at http://127.0.0.1:{PORT}", flush=True)
    server.serve_forever()
```

#### 3. Connect from OpenDive

1. Stop any running Whisper server using port `8178` (or set `PORT` and `OPENDIVE_WHISPER_PORT` to a matching custom port).
2. Run `python parakeet-server.py`.
3. In OpenDive, open **Settings → Connection**, select a provider that supports local Whisper transcription, click **Refresh** and wait for **Whisper ready**.

Parakeet detects the spoken language internally and ignores OpenDive's **Language** selector. Measured with short commands after warm-up, the stock multilingual model ran in roughly **205 ms** median on Linux CPU (`sherpa-onnx 2.0.4`, synthetic voices) and **228–475 ms** on a Ryzen 5 5600G (`int8`, PT-BR clips). Your microphone, voice and CPU can change accuracy and speed.

#### 4. Language-specific community fine-tunes (separate from the stock model)

The stock multilingual `parakeet-tdt-0.6b-v3-int8` model can occasionally drift into English on short clips in some languages (for example, Portuguese). If that happens, you can try a language-specific community fine-tune converted for `sherpa-onnx` instead of the stock checkpoint.

For **Brazilian Portuguese (PT-BR)**, one third-party Hugging Face example is [`joaorura/parakeet-tdt-0.6b-v3-ptBR-sherpa-onnx-int8`](https://huggingface.co/joaorura/parakeet-tdt-0.6b-v3-ptBR-sherpa-onnx-int8). It uses the same four files (`encoder.int8.onnx`, `decoder.int8.onnx`, `joiner.int8.onnx`, `tokens.txt`), so place them in a separate folder and point `PK_MODEL_DIR` to it before starting `parakeet-server.py`. Treat third-party checkpoints separately from the official `sherpa-onnx` release and verify their provenance and license before use.

## MiniCPM Live

MiniCPM-o 4.5 takes both microphone audio and images. It works on its own, without Whisper, Ollama or a second language model. MiniCPM Live answers in text. Its replies can’t click or type. You can still type [built-in commands](../README.md#local-commands) yourself.

From the Studio checkout above, run these commands.

```sh
npm run setup:opensky -- minicpm
npm run opensky -- minicpm --memory-saver
```

The model files total about 6.8 GB. Allow extra space for the build. For repeated sessions you can omit `--memory-saver` to keep the model loaded between connections. In a current source build of Studio, **Settings → Advanced → Opensky** also has Load and Unload controls for both servers. Choose one way to start each server.

Choose **MiniCPM Live** in OpenDive and start listening. Ask “What color is the button now?” as you switch windows. OpenDive sends one second of audio and one JPEG at a time, including during silence. **Stop** closes the session. In Memory Saver this releases the model. Stop the terminal server with Ctrl+C when you’re finished.

## Local services and privacy

| Service | Default address | Port override in OpenDive |
| --- | --- | --- |
| Ollama | `127.0.0.1:11434` | `OPENDIVE_OLLAMA_PORT` |
| MonstarX Studio | `127.0.0.1:8080` | `OPENDIVE_STUDIO_PORT` |
| Whisper | `127.0.0.1:8178` | `OPENDIVE_WHISPER_PORT` |
| MiniCPM | `127.0.0.1:9060` | `OPENDIVE_MINICPM_PORT` |

Overrides change the client port only. Use trusted local services. Loopback keeps traffic on this computer, but other programs on it could impersonate a service. OpenDive rejects redirects and requires Studio’s restricted MiniCPM build. That server uses temporary media files. An interrupted process can leave files behind. [Read the privacy notes](../SECURITY.md) before sharing a sensitive window.

If the model list is empty, start the server and refresh the connection. If you see **Text only**, check Whisper. For MiniCPM, unload other large models and give the first connection time to load the weights. No local route automatically falls back to a cloud provider.
