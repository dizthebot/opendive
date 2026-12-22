const { quickCommand } = require("./languages");
const { shortcut } = require("./shortcuts");
const { windowsApps } = require("./windows-apps");
const { website, webCommand } = require("./websites");
const folders = ["desktop", "downloads", "documents", "pictures", "videos"];
const programs = {
  calendar: ["Calendar", "outlookcal:"],
  mail: ["Mail", "mailto:"],
  calculator: ["Calculator", "calc.exe"],
  notes: ["Notes", "notepad.exe"],
  files: ["Finder", "explorer.exe"],
  browser: ["Safari", "https://www.google.com"],
  settings: ["System Settings", "ms-settings:"],
  music: ["Music", "spotify:"],
  camera: ["Photo Booth", "microsoft.windows.camera:"],
  spotify: ["Spotify", "spotify:"],
  chrome: ["Google Chrome", "chrome.exe"],
  slack: ["Slack", "slack:"],
  textedit: ["TextEdit", "notepad.exe"],
  notepad: ["TextEdit", "notepad.exe"],
};
const appNames = [...Object.keys(programs), ...folders];
if (process.platform === "win32")
  appNames.push(...windowsApps.filter((name) => !appNames.includes(name)));
// Names models often use for the same programs.
const aliases = {
  safari: "browser",
  "web browser": "browser",
  "default browser": "browser",
  "google chrome": "chrome",
  "microsoft edge": "edge",
  "microsoft word": "word",
  "microsoft excel": "excel",
  "microsoft teams": "teams",
  "visual studio code": "vscode",
  "vs code": "vscode",
  finder: "files",
  "file explorer": "files",
  "system settings": "settings",
  "system preferences": "settings",
  "photo booth": "camera",
  "apple music": "music",
};
// "Chrome", "Google Chrome.app" and "Safari" mean listed programs.
function appName(text) {
  const name = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\.app$/, "");
  return Object.hasOwn(aliases, name) ? aliases[name] : name;
}
// Every desktop driver accepts these chords.
const chordPattern =
  "(?:(?:primary|ctrl|alt|shift|meta)\\s*\\+\\s*){0,4}(?:[a-z0-9,./=[\\]-]|space|enter|tab|escape|backspace|delete|insert|home|end|left|right|up|down|pageup|pagedown|printscreen|f(?:1[0-2]|[1-9])|primary|ctrl|alt|shift|meta)";
const chordOnly = new RegExp("^" + chordPattern + "$", "i");
// Models and people spell the same keys many ways. Map every alias onto a
// canonical chord the drivers and chordPattern already accept.
const aliasKeys = {
  control: "ctrl",
  ctl: "ctrl",
  cmd: "primary",
  command: "primary",
  win: "meta",
  windows: "meta",
  "win key": "meta",
  "windows key": "meta",
  win_key: "meta",
  windows_key: "meta",
  "meta key": "meta",
  meta_key: "meta",
  "super key": "meta",
  super_key: "meta",
  super: "meta",
  os: "meta",
  gui: "meta",
  option: "alt",
  opt: "alt",
  return: "enter",
  cr: "enter",
  esc: "escape",
  del: "delete",
  ins: "insert",
  bs: "backspace",
  spacebar: "space",
  "space bar": "space",
  arrowup: "up",
  arrow_up: "up",
  "arrow up": "up",
  arrowdown: "down",
  arrow_down: "down",
  "arrow down": "down",
  arrowleft: "left",
  arrow_left: "left",
  "arrow left": "left",
  arrowright: "right",
  arrow_right: "right",
  "arrow right": "right",
  pgup: "pageup",
  page_up: "pageup",
  "page up": "pageup",
  prior: "pageup",
  pgdn: "pagedown",
  page_down: "pagedown",
  "page down": "pagedown",
  next: "pagedown",
  prtsc: "printscreen",
  prtscn: "printscreen",
  print: "printscreen",
  print_screen: "printscreen",
  equal: "=",
  equals: "=",
  minus: "-",
  dash: "-",
  hyphen: "-",
  comma: ",",
  period: ".",
  dot: ".",
  slash: "/",
  forwardslash: "/",
  bracketleft: "[",
  leftbracket: "[",
  bracketright: "]",
  rightbracket: "]",
};
// Empty components stay in the result so chordOnly and the drivers reject
// "+delete", "ctrl++a" and "ctrl+enter+" instead of dropping them. A literal
// plus stays unsupported: unshifted "=" types "=" on a US layout.
function normalizeShortcut(value) {
  return value
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .split("+")
    .map((part) => part.trim())
    .map((part) => (Object.hasOwn(aliasKeys, part) ? aliasKeys[part] : part))
    .join("+");
}

// Workflows also accept these prefixes but their values are case-sensitive.
function withoutCommandPrefix(input) {
  return input
    .replace(/^(?:hey,?\s+)?open\s*dive,?\s+/i, "")
    .replace(/^(?:please,?\s+)?(?:can|could)\s+you\s+/i, "")
    .replace(/^please,?\s+/i, "");
}
// Scan a transcript once from the end, including when punctuation is followed
// by ordinary text. Values inside the request must stay intact.
function trimSentence(input, punctuation = ".!?") {
  const text = input.trim();
  let end = text.length;
  while (end && punctuation.includes(text[end - 1])) end--;
  return text.slice(0, end).trimEnd();
}
function spoken(input) {
  const text = trimSentence(input).toLowerCase().replace(/\s+/g, " ");
  return withoutCommandPrefix(text).replace(/,? please$/, "");
}
const chineseCommands = (language = "auto") =>
  ["auto", "zh", "zh-Hans", "zh-Hant"].includes(language);
const arrows = { 左: "left", 右: "right", 上: "up", 下: "down" };

function local(input, language, platform = process.platform) {
  const typed = /^type ([\s\S]+)$/i.exec(input.trimStart());
  if (typed && typed[1].trim()) return { action: "type", text: typed[1] };
  const label = /^label ([\s\S]+)$/i.exec(input.trim());
  if (label) return { action: "label", text: label[1], x: 500, y: 400 };
  if (chineseCommands(language)) {
    if (
      /^(?:打开|打開|开启|開啟) *(?:Google +)?Chrome[。！.!]?$/i.test(
        input.trim(),
      )
    )
      return { action: "open", text: "chrome" };
    const arrow = /^按下?向([左右上下])[键鍵][。！.!]?$/.exec(input.trim());
    if (arrow) return { action: "press", text: arrows[arrow[1]] };
  }
  const text = spoken(input);
  const site = webCommand(text);
  if (site) return site;
  // "Open up Safari", "open the calculator app" and "open my pictures folder".
  const open =
    /^open (?:up )?(?:(?:my|the) )?([a-z ]+?)(?: (app|folder))?$/.exec(text);
  if (open) {
    const name = appName(open[1]);
    const kind = open[2];
    if (
      (kind !== "app" && folders.includes(name)) ||
      (kind !== "folder" &&
        (Object.hasOwn(programs, name) ||
          (platform === "win32" && windowsApps.includes(name))))
    )
      return { action: "open", text: name };
  }
  const step = shortcut(text, platform);
  if (step) return step;
  // Keep punctuation keys (press primary+.) intact and accept key aliases.
  // Normalize and validate each candidate in order: the raw text, then
  // prefixes stripped with the literal period kept, then the spoken form.
  // An invalid candidate falls through, so negations and added actions that
  // merely contain "press ..." stay rejected.
  const key = /^press ([\s\S]+)$/i;
  const spaced = input.trim().replace(/\s+/g, " ");
  for (const candidate of [input.trim(), withoutCommandPrefix(spaced), text]) {
    const chord = key.exec(candidate);
    if (!chord) continue;
    // Speech often omits the plus signs. Only split leading modifiers,
    // leaving names like "page down" and the model's grammar intact.
    let press = normalizeShortcut(chord[1]);
    if (!press.includes("+") && press.includes(" ")) {
      const words = press.split(" ");
      const modifiers = [];
      while (modifiers.length < 4 && words.length > 1) {
        const key = normalizeShortcut(words[0]);
        if (!/^(primary|ctrl|alt|shift|meta)$/.test(key)) break;
        modifiers.push(key);
        words.shift();
      }
      press = [...modifiers, normalizeShortcut(words.join(" "))].join("+");
    }
    if (chordOnly.test(press)) return { action: "press", text: press };
  }
  if (text === "click") return { action: "click" };
  const record = /^record (\d+)(?: seconds?)?$/.exec(text);
  if (record) return { action: "record", seconds: +record[1] };
  return quickCommand(input, language);
}

// Resolve a short follow-up only after a successful local scroll. Never infer
// clicks, target coordinates, or a direction from a model's previous actions.
class LocalCommands {
  constructor(now = () => performance.now()) {
    this.now = now;
  }
  reset() {
    this.previous = null;
  }
  match(input, language = "auto") {
    const previous = this.previous;
    this.reset();
    if (
      previous &&
      this.now() - previous.at < 15000 &&
      (/^(?:a little more|a bit more|scroll a little more)$/.test(
        spoken(input),
      ) ||
        (chineseCommands(language) &&
          /^(?:再滚动一点|再滾動一點|再捲動一點)[。！？.!?]?$/.test(
            input.trim(),
          )))
    )
      return { action: "scroll", dy: previous.direction * 200 };
    return local(input, language);
  }
  completed(step) {
    if (step.action === "scroll" && step.dy)
      this.previous = { at: this.now(), direction: Math.sign(step.dy) };
  }
}
const actions = [
  "open",
  "launch",
  "visit",
  "cua",
  "move",
  "drag",
  "click",
  "double_click",
  "right_click",
  "scroll",
  "press",
  "type",
  "label",
  "box",
  "line",
  "copy_region",
  "record",
  "wait",
];
const number = { type: "number", minimum: 0, maximum: 1000 };
// Keep the internal limit for existing workflows and defensive validation.
// A model gets one visual decision per image. Named sequences use run_steps.
const maxSteps = 8;
const tool = {
  type: "function",
  name: "desktop",
  description: `Use named Cua tools for known controls when available. Send exactly one desktop step per call. Wait for the returned screen before choosing the next action. Continue the same request until the requested effect is visible or you need the user's help. For predictable multi-action work in a known window prefer run_steps when available. All positions and dimensions use 0 to 1000 on each axis. Specify both x and y for clicks and scrolling. Never rely on the user pointer. Inspect the new screen before the next batch.`,
  parameters: {
    type: "object",
    required: ["steps"],
    properties: {
      steps: {
        type: "array",
        minItems: 1,
        maxItems: 1,
        items: {
          type: "object",
          required: ["action"],
          properties: {
            // The internal cua envelope is reserved for named calls.
            action: {
              type: "string",
              enum: actions.filter((name) => name !== "cua"),
            },
            effect: {
              type: "string",
              enum: require("./controls/cost").effects,
              description: "Effect of this action if known.",
            },
            x: number,
            y: number,
            toX: number,
            toY: number,
            w: number,
            h: number,
            text: {
              type: "string",
              description:
                "For press, use a single key or a chord like ctrl+shift+enter. Use type for literal text. For visit, use a public HTTPS homepage. For launch, use an installed app name. Otherwise type literal text, a label, shortcut or open alias: " +
                appNames.join(", "),
            },
            dy: {
              type: "integer",
              description: "Scroll amount. Positive down.",
            },
            seconds: {
              type: "number",
              description: "Recording length, 1–15 seconds",
            },
          },
        },
      },
    },
  },
};
function validate(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > maxSteps)
    throw Error(`Expected 1–${maxSteps} actions`);
  for (const s of steps) {
    if (!s || !actions.includes(s.action)) throw Error("Unsupported action");
    const { action: a, x, y, w, h } = s;
    if (
      ["open", "type", "press", "label", "launch", "cua"].includes(a) &&
      (typeof s.text !== "string" ||
        !s.text ||
        s.text.length > (a === "cua" ? 32000 : 5000))
    )
      throw Object.assign(Error("Invalid text"), { code: "INVALID_TEXT" });
    if (a === "visit") {
      const site = website(s.text);
      if (!site)
        throw Object.assign(
          Error("Use a website homepage with a valid public HTTPS address."),
          { code: "INVALID_DESTINATION" },
        );
      s.text = site.text;
    }
    if (a === "cua") {
      if (steps.length !== 1) throw Error("Use one native tool at a time");
      require("./cua-actions").parseTool(s.text);
    }
    if (
      a === "launch" &&
      (!/^[\p{L}\p{N}][\p{L}\p{N} .()+&_-]{0,95}$/u.test(s.text) ||
        /\.exe$/i.test(s.text) ||
        s.text.includes("&&"))
    )
      throw Object.assign(Error("Use an installed app name"), {
        code: "INVALID_DESTINATION",
      });
    if (a === "open") {
      const name = appName(s.text);
      if (!appNames.includes(name)) throw Error("Unsupported app");
      s.text = name;
    }
    if (a === "press") {
      s.text = normalizeShortcut(s.text);
      if (!chordOnly.test(s.text))
        throw Object.assign(Error("Unsupported shortcut"), {
          code: "INVALID_SHORTCUT",
        });
    }
    if (a === "scroll" && (!Number.isInteger(s.dy) || Math.abs(s.dy) > 3000))
      throw Object.assign(Error("Invalid scroll amount"), {
        code: "INVALID_SCROLL",
      });
    if (
      a === "record" &&
      (!Number.isInteger(s.seconds) || s.seconds < 1 || s.seconds > 15)
    )
      throw Error("Record 1–15 seconds");
    if (
      ["move", "drag", "label", "line", "box", "copy_region"].includes(a) ||
      x != null ||
      y != null
    ) {
      if (![x, y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000))
        throw Object.assign(Error("Invalid position"), {
          code: "INVALID_POSITION",
        });
    }
    if (
      a === "drag" &&
      (![s.toX, s.toY].every(
        (n) => Number.isFinite(n) && n >= 0 && n <= 1000,
      ) ||
        (x === s.toX && y === s.toY))
    )
      throw Object.assign(Error("Invalid drag destination"), {
        code: "INVALID_DRAG",
      });
    if (
      ["box", "line", "copy_region"].includes(a) &&
      (![w, h].every((n) => Number.isFinite(n) && n > 0) ||
        x + w > 1000 ||
        y + h > 1000)
    )
      throw Object.assign(Error("Invalid region"), { code: "INVALID_REGION" });
  }
  return steps;
}
// Model adapters sometimes use open or launch for a web destination.
// Keep the command validator for saved workflows and local aliases strict.
function modelSteps(steps, singleCommand = false, defer) {
  if (!Array.isArray(steps) || steps.length > maxSteps) return validate(steps);
  // Local and remote models share this visual schema. Only the native
  // function adapter may build an internal MCP envelope.
  if (steps.some((s) => s?.action === "cua"))
    throw Object.assign(Error("Use a declared action"), {
      code: "NAMED_TOOL_REQUIRED",
    });
  const plan = steps.map((step) => {
    if (
      !["open", "launch"].includes(step?.action) ||
      typeof step.text !== "string"
    )
      return step;
    const site = website(step.text);
    if (site) return site;
    if (step.action === "open" && !appNames.includes(appName(step.text))) {
      return { ...step, action: "launch" };
    }
    return step;
  });
  try {
    validate(plan);
  } catch (error) {
    // For a rejected position or amount we know which action was missing.
    // Never pass rejected arguments to the journal or back to the model.
    if (
      !singleCommand &&
      plan.length === 1 &&
      [
        "INVALID_POSITION",
        "INVALID_REGION",
        "INVALID_SCROLL",
        "INVALID_DRAG",
      ].includes(error.code) &&
      plan[0].action !== "cua"
    )
      defer?.([{ action: plan[0].action }]);
    throw error;
  }
  // A constrained voice shortcut has its own exact one-action target.
  // Some providers ignore maxItems. Fail before any side effect and return
  // a tool result, so the existing provider loop can correct the proposal.
  if (singleCommand) return plan.slice(0, 1);
  // A trailing wait from a legacy client needs only the new observation
  // already returned by this call. Never skip a wait before an action.
  while (plan.length > 1 && plan.at(-1).action === "wait") plan.pop();
  if (plan.length > 1) {
    // All steps are valid but share a stale observation. Retain the
    // outstanding operations for the next turn, never dispatch this batch.
    defer?.(plan);
    throw Object.assign(Error("Expected one desktop step"), {
      code: "MULTIPLE_DESKTOP_STEPS",
    });
  }
  return plan;
}
// This failure happens during validation of the whole call, before dispatch.
// Only known argument errors can be corrected. Never echo a URL, text,
// coordinates or exception from the rejected proposal back to a provider.
const corrections = {
  NAMED_TOOL_REQUIRED:
    "Call an advertised Cua function directly with its arguments object. Use desktop for a single visible action. Never embed a native request inside desktop.",
  NATIVE_TOKEN_REQUIRED:
    "Use get_window_state to obtain a fresh element_token. Use desktop for visible coordinates. Never override scope or delivery mode.",
  INVALID_DESTINATION:
    "Use visit only for a public HTTPS homepage without a path, query, credentials or port. Use launch only for an installed app name. If the requested destination cannot be opened safely, ask the user.",
  INVALID_POSITION:
    "Use both x and y, normalized separately from 0 to 1000 on the latest screen. Do not clamp or guess a target.",
  INVALID_DRAG:
    "For drag use distinct start (x, y) and end (toX, toY) positions from 0 to 1000 on the latest screen.",
  INVALID_REGION:
    "Use positive w and h. Both x + w and y + h must be at most 1000.",
  INVALID_SCROLL:
    "Use an integer dy between -3000 and 3000, positive down. Include the intended x and y.",
  INVALID_TEXT:
    "Provide the required nonempty text string for this action. Use at most 5000 characters for typing. Do not invent missing content.",
  INVALID_CUA_REQUEST:
    "Call a declared native function with an arguments object.",
};
function planFeedback(error) {
  if (Object.hasOwn(corrections, error.code))
    return (
      "No actions ran in this call. " +
      corrections[error.code] +
      " Correct only this call. Do not replay earlier actions."
    );
  if (error.code === "MULTIPLE_DESKTOP_STEPS")
    return "No actions ran in this call. Send exactly one desktop step now. Inspect its result before planning the next step. For a known window use run_steps with named controls when available. Do not replay earlier calls.";
  if (error.code !== "INVALID_SHORTCUT") throw error;
  return "No actions ran in this call. Invalid press shortcut. Use one key or modifiers joined with + (primary, ctrl, alt, shift, meta), then one letter, digit, F1-F12 or named key such as enter, tab, escape, space, left, right, up or down. Use separate steps for a sequence, type for literal text, or a visible control. Do not retry the same shortcut or replay previous calls.";
}
module.exports = {
  planFeedback,
  modelSteps,
  chineseCommands,
  spoken,
  trimSentence,
  withoutCommandPrefix,
  local,
  normalizeShortcut,
  LocalCommands,
  programs,
  folders,
  validate,
  tool,
  maxSteps,
};
