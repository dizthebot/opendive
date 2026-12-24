const $ = (id) => document.getElementById(id);
const input = $("prompt");
const defaultPrompt = input.placeholder;
let wording,
  workScope = "",
  progress = null;
let spoken = "";
let hint = defaultPrompt;
function preview(text) {
  spoken = text?.trim().replace(/\s+/gu, " ") || "";
  input.placeholder = spoken || hint;
}
function clearPreview() {
  if (!input.value.trim()) input.value = "";
  preview("");
}
function applyLanguage(settings) {
  const entry = settings.languages.find((l) => l.id === settings.language);
  wording = entry?.status;
  input.lang = $("answer").lang = entry?.id || "";
  hint = settings.wayland
    ? "label Hello"
    : entry?.examples && entry.id !== "en"
      ? "“" + entry.examples[0] + "”"
      : tr(defaultPrompt);
  preview(spoken);
  refresh();
}
let transcribed = false,
  voice = false,
  audioReady = false,
  audioTimer,
  muted = false,
  folded = false,
  busy = false,
  stream,
  context,
  recorder,
  display,
  opening,
  displayVersion = 0,
  mediaVersion = 0,
  version = 0;
const video = document.createElement("video");
video.muted = true;
const panel = document.querySelector("main");
let workingHeight = 0;
function resizeBar() {
  const style = getComputedStyle(panel);
  const settings = $("settings");
  let height =
    panel.getBoundingClientRect().height +
    parseFloat(style.marginTop) +
    parseFloat(style.marginBottom);
  if (!settings.hidden) {
    // Keep the window stable across tabs. The main process caps it to the work area.
    const limit = parseFloat(getComputedStyle(settings).maxHeight);
    height += limit - settings.offsetHeight;
  }
  // Progress messages often alternate between one and two lines. Keep the
  // working window stable and only grow it when more content needs space.
  if (busy && settings.hidden && !folded) {
    workingHeight = Math.max(workingHeight, height);
    height = workingHeight;
  } else workingHeight = 0;
  height = Math.ceil(height);
  dive.send(
    "resize",
    height,
    !settings.hidden,
    folded,
    !settings.hidden && settings.classList.contains("workspace"),
  );
}
const barObserver = new ResizeObserver(resizeBar);
barObserver.observe(panel);
// Switching tabs can change the content height without resizing the panel.
for (const child of $("settings").children) barObserver.observe(child);

// The live state already has a dedicated line. Avoid opening an answer
// panel for a second copy of "Listening" on every quiet turn.
let listeningMessage = false,
  progressPhase = "";
const progressPhases = new Set([
  "Transcribing locally…",
  "Looking…",
  "Thinking…",
  "Thinking locally…",
]);
const playback = new ReplyAudio();
playback.change = (active) => {
  $("muteReply").hidden = !active;
  $("stop").hidden = !active && !busy && !voice;
  $("identity").classList.toggle("speaking", active);
  refresh();
};
playback.unavailable = () => {
  $("voiceNotice").textContent = tr(
    "Voice unavailable. Check your reply engine in Connection.",
  );
  $("voiceNotice").hidden = false;
};
$("muteReply").onclick = () => {
  dive.send("silenceReader");
  playback.stop();
};
function syncResponse() {
  $("response").hidden =
    !$("approval").hidden ||
    !$("answer").textContent ||
    (((listeningMessage && voice) || (!!progressPhase && busy)) &&
      !$("identity").hidden);
}
function foldBar(value) {
  if (value && (!$("settings").hidden || !$("approval").hidden)) return;
  folded = value;
  $("command").classList.toggle("folded", value);
  $("fold").setAttribute("aria-expanded", String(!value));
  $("fold").title = value ? tr("Expand bar") : tr("Minimize bar");
  $("fold").setAttribute("aria-label", $("fold").title);
  $("expandBar").hidden = !value;
  input.hidden = value;
  refresh();
  resizeBar();
  if (!value) input.focus();
}
$("fold").onclick = () => foldBar(!folded);
$("expandBar").onclick = () => foldBar(false);
function muteMic(value) {
  if (!voice) return;
  muted = value;
  for (const track of stream?.getAudioTracks() || []) track.enabled = !muted;
  refresh();
}
$("micToggle").onclick = () => muteMic(!muted);
function refresh() {
  const text = !!input.value.trim();
  $("go").hidden =
    (folded && (voice || text)) || (!text && (voice || !!prefs?.wayland));
  $("go").classList.toggle("text", text);
  $("go").classList.toggle("voice", voice);
  $("go").title = text
    ? tr("Run command")
    : voice
      ? tr("End voice")
      : tr("Start voice");
  $("go").setAttribute("aria-label", $("go").title);
  $("fold").title = folded ? tr("Expand bar") : tr("Minimize bar");
  $("fold").setAttribute("aria-label", $("fold").title);
  $("stop").hidden = !busy && !voice && !playback.active;
  $("micToggle").hidden = !voice;
  $("micToggle").classList.toggle("muted", muted);
  $("micToggle").title = muted
    ? tr("Unmute microphone")
    : tr("Mute microphone");
  $("micToggle").setAttribute("aria-label", $("micToggle").title);
  $("micToggle").setAttribute("aria-pressed", String(muted));
  $("sun").classList.toggle("listening", voice && !muted && !playback.reading);
  $("sun").classList.toggle("working", busy && !playback.active);
  $("sun").classList.toggle("speaking", playback.active && !playback.pending);
  $("sharing").hidden = !voice;
  $("activeModel").hidden = voice;
  if (voice && workScope) {
    $("sharingMode").textContent = tr("Window tools");
  } else if (voice) {
    const live =
      prefs?.liveVideo ||
      prefs?.liveModels?.[prefs.provider] ||
      prefs?.provider === "minicpm";
    $("sharingMode").textContent = live ? tr("Live screen") : tr("Snapshots");
  }
  if (voice && prefs) {
    const provider = prefs.provider;
    const mode = modelMode(
      {
        provider,
        live: !!prefs.liveModels?.[provider],
        whisper: transcribed,
        voice: true,
        driver: prefs.driverAvailable,
        replies: prefs.speakReplies,
        reader: prefs.readers?.[provider],
        bound: !!workScope,
        known: ![
          "custom",
          "trustedrouter",
          "openrouter",
          "deepseek",
          "vercel",
        ].includes(provider),
      },
      tr,
    );
    $("sharing").title = [workScope || $("activeModel").textContent, mode].join(
      " · ",
    );
    $("sharing").setAttribute("aria-label", $("sharing").title);
    $("go").setAttribute("aria-description", $("sharing").title);
  } else {
    $("go").removeAttribute("aria-description");
  }
  $("state").textContent = playback.active
    ? playback.pending
      ? tr("Preparing voice…")
      : tr("Speaking")
    : busy
      ? progressPhase || wording?.working || tr("Working")
      : voice
        ? muted
          ? tr("Mic off")
          : audioReady
            ? wording?.listening || tr("Listening")
            : tr("Starting mic…")
        : "";
  $("compactText").textContent = voice
    ? $("sharingMode").textContent
    : $("state").textContent ||
      (text
        ? tr("Resume typing")
        : previousReply
          ? tr("Answer ready")
          : "OpenDive");
  $("expandBar").title = voice
    ? $("sharing").title + " · " + tr("Expand bar")
    : tr("Expand bar");
  $("identity").classList.toggle("listening", voice);
  syncResponse();
  companion.paint();
}
function showApprovalReset(requested, saved) {
  if (requested !== "all" && saved === "all")
    status(
      tr(
        "Connection changed. Action approval was reset to Ask for sensitive actions. You can change it in Settings.",
      ),
    );
}
let updateProgressText = "";
function refreshUpdateStatus() {
  if (prefs?.windowsStore) return;
  $("updateStatus").textContent =
    updateProgressText || tr("Updates from GitHub");
}
let previousReply = "",
  answerReady = false;
$("answer").addEventListener("click", (e) => {
  const link = e.target.closest("a");
  if (!link) return;
  e.preventDefault();
  if (e.isTrusted) dive.invoke("replyLink", link.href).catch(fail);
});
let whisperAttempt = 0,
  startErrorTimer;
function status(text, whisperHelp = false, streaming = false) {
  if (text) clearTimeout(startErrorTimer);
  if (
    folded &&
    !busy &&
    !voice &&
    !streaming &&
    text &&
    ![tr("Listening…"), "Listening…", "Thinking…"].includes(text)
  )
    foldBar(false);
  $("voiceNotice").hidden = true;
  $("resultNotice").hidden = true;
  $("continueTask").hidden = true;
  whisperAttempt++;
  $("whisperHelp").hidden = !whisperHelp;
  $("whisperCheck").disabled = false;
  const answer = $("answer");
  answer.setAttribute("aria-busy", String(streaming));
  const { scrollTop, scrollHeight, clientHeight } = answer;
  const atBottom = scrollHeight - clientHeight - scrollTop <= 1;
  listeningMessage = text === "Listening…" || text === tr("Listening…");
  progressPhase =
    !streaming && (busy || voice) && progressPhases.has(text) ? tr(text) : "";
  text = String(text ?? "");
  const reply =
    wording && text === "Listening…"
      ? wording.listening + "…"
      : wording && text === "Done"
        ? wording.done
        : text;
  const continuing = previousReply !== "" && reply.startsWith(previousReply);
  const focused = continuing && answer.contains(document.activeElement);
  if (reply !== previousReply || !answer.textContent)
    renderReply(answer, reply, continuing);
  if (focused && !answer.contains(document.activeElement))
    answer.focus({ preventScroll: true });
  answerReady = false;
  previousReply = reply;
  // Show short progress phases in the existing status line. Opening a
  // new panel for each phase also moves the native window near a screen edge.
  refresh();
  // Keep the reader's place only while the same reply is growing or finishing.
  answer.scrollTop =
    continuing && (focused || !atBottom) ? scrollTop : answer.scrollHeight;
}
function fail(e) {
  status(
    tr(e.message.replace(/^Error invoking remote method '[^']+': Error: /, "")),
  );
}
input.oninput = () => {
  refresh();
  if (!prefs?.wayland && input.value.length === 1 && $("settings").hidden)
    dive.send("warm");
};
input.onkeydown = (event) => {
  if (
    event.key !== "Enter" ||
    event.shiftKey ||
    event.isComposing ||
    event.keyCode === 229
  )
    return;
  event.preventDefault();
  if (!event.repeat) $("command").requestSubmit();
};
let continuation;
function answerContinuation(resume) {
  if (continuation == null) return;
  dive.send("continueTask", continuation, resume);
  continuation = null;
  $("continueTask").hidden = true;
  resizeBar();
}
$("continueTask").onclick = () => answerContinuation(true);
$("dismiss").onclick = () => {
  answerContinuation(false);
  status("");
  // A transient progress row can open and close between ResizeObserver
  // callbacks. Always collapse the actual native hit area on dismissal.
  resizeBar();
};
$("whisperGuide").onclick = async () => {
  const attempt = whisperAttempt;
  try {
    await dive.invoke("localGuide", "whisper");
  } catch (error) {
    if (attempt === whisperAttempt) fail(error);
  }
};
$("whisperCheck").onclick = async () => {
  status(tr("Checking local Whisper…"), true);
  $("whisperCheck").disabled = true;
  const attempt = whisperAttempt;
  try {
    const problem = await dive.invoke("checkWhisper");
    if (attempt !== whisperAttempt) return;
    if (problem) status(problem, true);
    else status(tr("Whisper ready. Press the microphone to start."));
  } catch (error) {
    if (attempt === whisperAttempt) fail(error);
  }
};
function release() {
  version++;
  mediaVersion++;
  releaseDisplay();
}
function releaseDisplay() {
  displayVersion++;
  if (recorder?.state === "recording") recorder.stop();
  display?.getTracks().forEach((t) => t.stop());
  display = null;
  video.srcObject = null;
  frameCanvas.width = 0;
  opening = null;
}
let broadcastPeer;
function reset() {
  broadcastPeer?.close();
  broadcastPeer = null;
  clearTimeout(audioTimer);
  audioReady = false;
  playback.stop();
  release();
  context?.close();
  context = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  voice = busy = false;
  muted = false;
  $("sun").style.transform = "";
  for (const bar of $("micLevel").children)
    bar.style.removeProperty("transform");
  $("approval").hidden = true;
  clearPreview();
  refresh();
}
async function startVoice(automatic) {
  const v = version;
  const session = await dive.invoke("voice", automatic);
  if (v !== version || !session) return;
  transcribed = session.transcribed;
  voice = true;
  refresh();
  const mic = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  if (v !== version) {
    mic.getTracks().forEach((t) => t.stop());
    return;
  }
  stream = mic;
  for (const track of mic.getAudioTracks()) track.enabled = !muted;
  function audioFailed() {
    if (v !== version) return;
    dive.send("stop", "microphone");
    reset();
  }
  const track = mic.getAudioTracks()[0];
  if (!track || track.readyState === "ended") return audioFailed();
  track.onended = audioFailed;
  // The worklet produces frames even when the track is muted. One deadline
  // detects device stalls without starting a timer for every audio block.
  let lastBlock = performance.now();
  function checkAudio() {
    if (v !== version) return;
    const remaining = 5000 - (performance.now() - lastBlock);
    if (remaining <= 0) return audioFailed();
    audioTimer = setTimeout(checkAudio, remaining);
  }
  checkAudio();
  const rate = session.rate || 24000;
  context = new AudioContext({ sampleRate: rate });
  await context.audioWorklet.addModule("audio.js");
  if (v !== version) return;
  const processor = new AudioWorkletNode(context, "pcm");
  processor.onprocessorerror = audioFailed;
  const source = context.createMediaStreamSource(stream);
  source.connect(processor).connect(context.destination);
  // Sample the same microphone locally. No second stream, timer or playback.
  const meter = context.createAnalyser?.();
  if (meter) {
    meter.fftSize = 512;
    meter.minDecibels = -72;
    meter.maxDecibels = -22;
    meter.smoothingTimeConstant = 0.65;
    source.connect(meter);
  }
  const bins = meter && new Uint8Array(meter.frequencyBinCount);
  let paint = false;
  processor.port.onmessage = (e) => {
    if (!voice || v !== version) return;
    if (e.data?.byteLength !== rate / 25) return audioFailed();
    lastBlock = performance.now();
    if (!audioReady && !session.liveSession) {
      audioReady = true;
      refresh();
    }
    // Keep synthesized replies out of a non-Live microphone turn.
    if (!playback.reading && !session.liveSession) dive.send("audio", e.data);
    paint = !paint;
    if (!paint || !meter || document.hidden) return;
    meter.getByteFrequencyData(bins);
    const bars = $("micLevel").children;
    const levels = micBands(bins, meter.fftSize, meter.context.sampleRate);
    const power = muted || playback.reading ? 0 : Math.max(...levels) - 0.14;
    $("sun").style.transform = "scale(" + (1 + power * 0.13) + ")";
    for (let i = 0; i < bars.length; i++)
      bars[i].style.transform = "scaleY(" + levels[i] + ")";
  };
  await context.resume();
  if (v === version && session.capture) await capture();
  const id = session.liveSession;
  if (!id || v !== version) return;
  if (!session.capture) await capture();
  if (v !== version) return;
  const peer = liveVideo({
    reference: prefs?.liveReference
      ? () => {
          if (
            v !== version ||
            !voice ||
            !display ||
            workScope ||
            video.readyState < 2
          )
            return;
          const { videoWidth: w, videoHeight: h } = video;
          if (!w || !h) return;
          const canvas = document.createElement("canvas");
          const scale = Math.min(1, 768 / Math.max(w, h));
          canvas.width = Math.round(w * scale);
          canvas.height = Math.round(h * scale);
          canvas
            .getContext("2d")
            .drawImage(video, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL("image/jpeg", 0.7);
        }
      : undefined,
    offer: (sdp) => dive.invoke("liveOffer", id, sdp),
    caption: (text) => {
      if (v === version && !busy) preview(text);
    },
    interrupt: (task) => {
      if (v === version) dive.send("liveInterrupt", id, task);
    },
    run: (task, text, context, image) => {
      if (v === version) dive.send("liveTask", id, task, text, context, image);
    },
    ready: () => {
      if (v === version) {
        audioReady = true;
        status("");
        refresh();
      }
    },
    fail: () => {
      if (v === version) {
        dive.send("stop");
        startErrorTimer = setTimeout(
          () => fail(Error("GPT-Live disconnected. Start voice to reconnect.")),
          60,
        );
      }
    },
  });
  broadcastPeer = { ...peer, id };
  await peer.start(track, display.getVideoTracks()[0]);
}
function micBands(bins, size, rate) {
  let start = Math.max(1, Math.round((75 * size) / rate));
  return [180, 380, 850, 1900, 5200].map((hz) => {
    const end = Math.min(bins.length, Math.round((hz * size) / rate));
    let peak = 0;
    for (; start < end; start++) peak = Math.max(peak, bins[start]);
    return 0.14 + (0.86 * peak) / 255;
  });
}
$("command").onsubmit = async (e) => {
  e.preventDefault();
  if (!$("settings").hidden) return;
  if (!input.value.trim()) input.value = "";
  if (input.value.trim()) {
    clearTimeout(startErrorTimer);
    preview("");
    dive.send("command", input.value);
    input.value = "";
    refresh();
  } else if (prefs?.wayland) return;
  else if (voice) dive.send("stop");
  else await beginVoice();
};
// A second press while voice is still connecting would open another
// microphone that Stop never releases.
let starting;
async function beginVoice(automatic = false) {
  if (starting === version) return;
  clearTimeout(startErrorTimer);
  const requested = (starting = version);
  try {
    if (!prefs?.onboarded) {
      await openSettings();
      return;
    }
    await startVoice(automatic);
  } catch (e) {
    // Stop can close the AudioContext while addModule is still loading.
    // A cancelled start must never shut down the next recording.
    if (requested !== version) return;
    dive.send("stop");
    startErrorTimer = setTimeout(() => fail(e), 60);
  } finally {
    if (starting === requested) starting = undefined;
  }
}
$("stop").onclick = () => dive.send("stop");
document.onkeydown = (e) => {
  if (e.isComposing) return;
  if (
    e.key?.toLowerCase() === "d" &&
    (e.metaKey || e.ctrlKey) &&
    !e.altKey &&
    !e.shiftKey &&
    $("settings").hidden &&
    !prefs?.wayland
  ) {
    e.preventDefault();
    if (e.repeat || !$("approval").hidden) return;
    if (folded) foldBar(false);
    if (voice) {
      muteMic(!muted);
      if (muted) input.focus();
    } else beginVoice();
    return;
  }
  if (e.key === "Escape") {
    if (!$("settings").hidden) {
      if (!$("settings").querySelector("select:open")) $("back").click();
    } else if (voice || busy || changing || playback.active) dive.send("stop");
    else dive.send("hide");
  }
};
function capture() {
  if (opening) return opening;
  const v = displayVersion;
  const attempt = (async () => {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 24 },
      audio: false,
    });
    if (v !== displayVersion) {
      s.getTracks().forEach((t) => t.stop());
      throw Error("Cancelled");
    }
    display = s;
    s.getVideoTracks()[0].onended = () => {
      if (s !== display) return;
      // Revoke pending frames immediately, before the round trip through main.
      release();
      dive.send("stop");
    };
    video.srcObject = s;
    await video.play();
  })();
  opening = attempt;
  // A failed open must not be reused by later requests.
  attempt.catch(() => {
    if (opening === attempt) releaseDisplay();
  });
  return attempt;
}
const frameCanvas = document.createElement("canvas");
async function media(kind, arg, fresh = false, request = mediaVersion) {
  if (fresh) {
    // Bind every GNOME recording to a new verified source. Leave the voice
    // session and any newer recording alone on failure or cancellation.
    releaseDisplay();
    const current = displayVersion;
    try {
      return await media(kind, arg, false, request);
    } finally {
      if (current === displayVersion) releaseDisplay();
    }
  }
  const source = displayVersion;
  await capture();
  if (source !== displayVersion || request !== mediaVersion) return;
  // Wait for the compositor instead of sleeping after every input. An idle
  // screen may never deliver another video frame, so always bound the wait.
  if (kind === "frame" && arg === "next" && video.requestVideoFrameCallback) {
    await new Promise((resolve) => {
      const id = video.requestVideoFrameCallback(() => {
        clearTimeout(timer);
        resolve();
      });
      const timer = setTimeout(() => {
        video.cancelVideoFrameCallback(id);
        resolve();
      }, 65);
    });
  }
  if (source !== displayVersion || request !== mediaVersion) return;
  if (kind === "record") {
    const parts = [];
    const blob = await new Promise((resolve, reject) => {
      recorder = new MediaRecorder(display, { mimeType: "video/webm" });
      const current = recorder;
      current.ondataavailable = (e) => parts.push(e.data);
      current.onerror = () => reject(Error("Recording failed"));
      current.onstop = () => resolve(new Blob(parts));
      current.start();
      setTimeout(() => {
        if (current.state === "recording") current.stop();
      }, arg * 1000);
    });
    return blob.arrayBuffer();
  }
  const { videoWidth: w, videoHeight: h } = video;
  if (!w || !h) throw Error("No screen image from the desktop.");
  const c = kind === "crop" ? document.createElement("canvas") : frameCanvas;
  const r = kind === "crop" ? arg : { x: 0, y: 0, w: 1000, h: 1000 };
  const scale = kind === "crop" ? 1 : Math.min(1, 1440 / Math.max(w, h));
  const width = Math.max(1, Math.round(((w * r.w) / 1000) * scale));
  const height = Math.max(1, Math.round(((h * r.h) / 1000) * scale));
  if (c.width !== width) c.width = width;
  if (c.height !== height) c.height = height;
  c.getContext("2d").drawImage(
    video,
    (w * r.x) / 1000,
    (h * r.y) / 1000,
    (w * r.w) / 1000,
    (h * r.h) / 1000,
    0,
    0,
    c.width,
    c.height,
  );
  return kind === "crop" ? c.toDataURL() : c.toDataURL("image/jpeg", 0.78);
}
dive.on("ui", async (name, data) => {
  if (name === "updateProgress") {
    $("checkUpdates").disabled = !!data;
    updateProgressText = data || "";
    refreshUpdateStatus();
    return;
  }
  switch (name) {
    case "setup":
      input.value = data;
      refresh();
      if ($("settings").hidden) $("gear").click();
      break;
    case "reconnect":
      if ($("settings").hidden) openSettings(null, true);
      break;
    case "openPermissions":
      if ($("settings").hidden) await openSettings(null, false, "Permissions");
      else tabs("Permissions");
      break;
    case "model":
      displayModel(prefs.provider, data);
      break;
    case "focus":
      if (folded) foldBar(false);
      input.focus();
      break;
    case "narrate":
      await playback.narrate(data);
      break;
    case "speaker":
      if (!data) playback.stop();
      else
        try {
          playback.play(data);
        } catch {
          playback.stop();
          status(tr("Audio unavailable. Check your output device."));
        }
      break;
    case "progress":
      progress = data;
      companion.sync();
      $("sun").setAttribute("data-phase", data ? "action" : "");
      taskStrip();
      break;
    case "scope":
      updateScope(data);
      break;
    case "editable":
      editable = data;
      taskStrip();
      break;
    case "editing":
      changing = data;
      taskStrip();
      if (data) {
        if (folded) foldBar(false);
        input.focus();
        input.placeholder = tr("What should change?");
      } else preview("");
      break;
    case "review":
      if (data && folded) foldBar(false);
      if (data) playback.stop();
      $("approval").hidden = !data;
      taskStrip();
      syncResponse();
      break;
    case "previewReply":
      $("sun").setAttribute("data-phase", "answer");
      status(data, false, true);
      break;
    case "continueTask":
      continuation = data;
      $("continueTask").hidden = data == null;
      $("continueTask").textContent = tr("Continue");
      resizeBar();
      break;
    case "resultNotice":
      $("resultNotice").textContent = data;
      $("resultNotice").hidden = false;
      companion.paint();
      resizeBar();
      break;
    case "talk":
      companion.hotkey(data);
      break;
    case "answerReady":
      answerReady = true;
      companion.paint();
      break;
    case "status":
      $("sun").setAttribute("data-phase", busy ? "thinking" : "");
      status(data);
      break;
    case "whisperUnavailable":
      status(data, true);
      break;
    case "partial":
      preview(data);
      break;
    case "busy":
      if (data && playback.reading) $("muteReply").onclick();
      if (data && !$("whisperHelp").hidden) status("");
      if (!data) clearPreview();
      busy = data;
      refresh();
      taskStrip();
      if (!data) resizeBar();
      break;
    case "liveResult":
      if (broadcastPeer && broadcastPeer.id === data.session)
        broadcastPeer.reply(data.id, data.text);
      break;
    case "reset":
      companion.reset();
      reset();
      taskStrip();
      break;
    case "release":
      release();
      break;
    case "cancel":
      mediaVersion++;
      if (recorder?.state === "recording") recorder.stop();
      break;
    case "media": {
      const request = mediaVersion;
      try {
        const value = await media(data.kind, data.arg, data.fresh, request);
        if (request === mediaVersion) dive.send("result", data.id, value);
      } catch (e) {
        if (request === mediaVersion)
          dive.send("result", data.id, null, e.message);
      }
    }
  }
});
input.focus();
