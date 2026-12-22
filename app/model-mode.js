// OpenRouter Live uses one API key but two different recipients. Keep
// existing Gemini preferences in their original slot on upgrade.
function providerScope(provider, model) {
  return provider === "routerlive" &&
    typeof model === "string" &&
    model.startsWith("openai/")
    ? "routerlive:openai"
    : provider;
}

// Describe the current route. Never probe a device or enable sharing here.
function modelMode({
  provider,
  live,
  whisper,
  voice,
  driver,
  replies,
  reader,
  bound,
  known,
  mic,
  screenAccess,
}) {
  const local = ["ollama", "studio", "minicpm"].includes(provider);
  const readOnly = provider === "minicpm";
  const streamed = live || readOnly || provider === "api";
  const input = ["restricted", "settings"].includes(mic)
    ? "Microphone blocked"
    : voice === false
      ? whisper
        ? "Text only (local Whisper unavailable)"
        : "Text only"
      : whisper
        ? "Local Whisper transcript"
        : streamed
          ? "Streaming microphone"
          : voice === true
            ? "Audio clips"
            : "Audio support unknown";
  const screen = bound
    ? "Selected window only"
    : screenAccess === "restricted"
      ? "Screen blocked"
      : readOnly
        ? "Local screen every second"
        : live
          ? "Live screen (adaptive, up to 1 background image/s)"
          : known
            ? "Screen snapshots"
            : "Screen support unverified";
  const actions = readOnly
    ? "Read-only"
    : !driver
      ? "Cua unavailable"
      : local
        ? "Local action plans"
        : !known
          ? "Tool support unverified"
          : "Direct Cua tools";
  const output = !replies
    ? "Speech off"
    : streamed && !readOnly
      ? "Live voice"
      : reader && reader !== "system"
        ? "Reader " + reader
        : "System voice";
  return [input, screen, actions, output].join(" · ");
}
const reviewHints = {
  all: "Review sensitive actions such as clicks, typing and native Cua requests before they run.",
  matters:
    "OpenDive uses control names and the kind of input to decide when to ask. It can miss risks. Native tools still require review.",
  clicks:
    "Review clicks and drags. The model can type, use keyboard shortcuts, record your screen and replace your clipboard without asking. Native tools still require review.",
  never:
    "The model can click, type, use keyboard shortcuts, record your screen and replace your clipboard without asking. Review native tools, app launches, websites, workflows and numbered selections.",
  automatic:
    "The model can click, type, use keyboard shortcuts, record your screen and replace your clipboard without asking. This also allows numbered selections, native tools, app launches, websites and workflows without review.",
};
if (typeof module !== "undefined")
  module.exports = { modelMode, providerScope, reviewHints };
