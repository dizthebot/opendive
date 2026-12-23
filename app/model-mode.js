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
function modelMode(
  {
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
  },
  t = (s, v) => (v ? s.replace(/\{([a-z]+)\}/g, (_, k) => String(v[k])) : s),
) {
  const local = ["ollama", "studio", "minicpm"].includes(provider);
  const readOnly = provider === "minicpm";
  const streamed = live || readOnly || provider === "api";
  const input = ["restricted", "settings"].includes(mic)
    ? t("Microphone blocked")
    : voice === false
      ? whisper
        ? t("Text only (local Whisper unavailable)")
        : t("Text only")
      : whisper
        ? t("Local Whisper transcript")
        : streamed
          ? t("Streaming microphone")
          : voice === true
            ? t("Audio clips")
            : t("Audio support unknown");
  const screen = bound
    ? t("Selected window only")
    : screenAccess === "restricted"
      ? t("Screen blocked")
      : readOnly
        ? t("Local screen every second")
        : live
          ? t("Live screen (adaptive, up to 1 background image/s)")
          : known
            ? t("Screen snapshots")
            : t("Screen support unverified");
  const actions = readOnly
    ? t("Read-only")
    : !driver
      ? t("Cua unavailable")
      : local
        ? t("Local action plans")
        : !known
          ? t("Tool support unverified")
          : t("Direct Cua tools");
  const output = !replies
    ? t("Speech off")
    : streamed && !readOnly
      ? t("Live voice")
      : reader && reader !== "system"
        ? t("Reader {reader}", { reader })
        : t("System voice");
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
