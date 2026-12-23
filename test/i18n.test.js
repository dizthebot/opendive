const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const parse5 = require("parse5");
const {
  language,
  uiLanguageCode,
  resolveLocale,
  messagesFor,
  translate,
  translateDocument,
} = require("../app/i18n");

test("Korean regional variants select Korean and unsupported UI locales fall back to English", () => {
  for (const locale of ["ko", "ko-KR", "ko_KR", "KO-kp"])
    assert.equal(language(locale), "ko");
  for (const locale of ["en", "ja-JP", "kok", undefined])
    assert.equal(language(locale), "en");
  assert.equal(translate("en", "Start listening"), "Start listening");
  assert.equal(translate("ko", "Start listening"), "듣기 시작");
  assert.equal(translate("ko", "External diagnostic"), "External diagnostic");
});

test("the approval reset notice is translated", () => {
  const notice =
    "Connection changed. Action approval was reset to Ask for sensitive actions. You can change it in Settings.";
  for (const locale of ["ko", "zh-Hans", "zh-Hant"])
    assert.notEqual(translate(locale, notice), notice);
});

test("Chinese UI honors the script before the region and survives a second lookup", () => {
  for (const locale of [
    "zh",
    "zh-CN",
    "zh_SG",
    "zh-MY",
    "ZH-hans-TW",
    "zh-Hans-HK",
  ])
    assert.equal(language(locale), "zh-Hans");
  for (const locale of ["zh-TW", "zh_hk", "ZH-MO", "zh_Hant_CN", "zh-Hant-TW"])
    assert.equal(language(locale), "zh-Hant");
  for (const locale of ["zh-Hans", "zh-Hant"])
    assert.equal(language(language(locale)), locale);
  for (const locale of ["zhx", "en-ZH", "en-HK", "ja-TW", null])
    assert.equal(language(locale), "en");
});

test("Chinese privacy and review prompts preserve recipients, consent and diagnostics", () => {
  const notice =
    "Opening OpenDive will stream your mic and primary screen to {provider} until you stop. API charges may apply.";
  for (const [locale, privacy, allow] of [
    [
      "zh-Hans",
      /麦克风音频和主屏幕画面.*OpenRouter 和 Google.*直到你停止监听.*API 费用/,
      "仅允许一次",
    ],
    [
      "zh-Hant",
      /麥克風音訊和主螢幕畫面.*OpenRouter 和 Google.*直到你停止聆聽.*API 費用/,
      "僅允許一次",
    ],
  ]) {
    const provider = translate(locale, "OpenRouter and Google");
    assert.match(translate(locale, notice, { provider }), privacy);
    assert.equal(translate(locale, "Allow once"), allow);
    assert.match(
      translate(locale, "{permission} access failed. {error}", {
        permission: translate(locale, "Screen"),
        error: "NotAllowedError {provider}",
      }),
      /NotAllowedError \{provider\}$/,
    );
    assert.equal(
      translate(locale, "External diagnostic"),
      "External diagnostic",
    );
  }
});

test("OpenRouter OpenAI Realtime privacy notices are localized", () => {
  const description =
    "While listening, OpenRouter and OpenAI receive mic audio and your primary screen at up to 1 frame/sec, even during silence. Uses your OpenRouter key and credits. Realtime is in alpha.";
  for (const locale of ["ko", "zh-Hans", "zh-Hant"]) {
    assert.notEqual(
      translate(locale, "OpenRouter and OpenAI"),
      "OpenRouter and OpenAI",
    );
    assert.notEqual(translate(locale, description), description);
    assert.match(translate(locale, "OpenRouter and OpenAI"), /OpenAI/);
    assert.match(translate(locale, description), /OpenAI/);
  }
});

test("the action approval warning covers the risks in every UI language", () => {
  const { reviewHints } = require("../app/model-mode");
  for (const [locale, risks] of [
    ["en", /type.*keyboard shortcuts.*record your screen.*clipboard/],
    ["ko", /텍스트.*단축키.*녹화.*클립보드/],
    ["zh-Hans", /输入.*快捷键.*录制.*剪贴板/],
    ["zh-Hant", /輸入.*快速鍵.*錄製.*剪貼簿/],
  ]) {
    for (const [mode, warning] of Object.entries(reviewHints)) {
      const text = translate(locale, warning);
      if (locale !== "en") assert.notEqual(text, warning);
      if (["clicks", "never", "automatic"].includes(mode))
        assert.match(text, risks, locale);
      if (["never", "automatic"].includes(mode))
        assert.match(text, /numbered selections|번호|编号|編號/);
    }
  }
});

test("provider notices preserve dynamic values and privacy details", () => {
  const notice =
    "Opening OpenDive will stream your mic and primary screen to {provider} until you stop. API charges may apply.";
  assert.equal(
    translate("en", notice, { provider: "Google" }),
    "Opening OpenDive will stream your mic and primary screen to Google until you stop. API charges may apply.",
  );
  const ko = translate("ko", notice, { provider: "OpenRouter와 Google" });
  assert.match(ko, /중지할 때까지 마이크 음성과 주 화면/);
  assert.match(ko, /OpenRouter와 Google/);
  assert.match(ko, /API 요금/);
});

test("static localization updates text and ARIA, but not option values or scripts", () => {
  const label = { parentElement: { closest: () => null } };
  const script = { data: "Stop", parentElement: { closest: () => true } };
  const attrs = new Map([["value", "Settings"]]);
  const element = {
    hasAttribute: (name) => attrs.has(name),
    setAttribute: (name, value) => attrs.set(name, value),
    getAttribute: (name) => attrs.get(name),
  };
  const doc = {
    documentElement: {},
    body: {},
    createTreeWalker: () => {
      const nodes = [label, script];
      return { nextNode: () => nodes.shift() };
    },
    querySelectorAll: () => [element],
  };
  for (const [locale, settings, voice] of [
    ["ko", "설정", "음성 시작"],
    ["zh-Hans", "设置", "启动语音"],
    ["zh-Hant", "設定", "啟動語音"],
  ]) {
    label.data = "  Settings\n";
    attrs.set("aria-label", "Start voice");
    attrs.set("title", "Settings");
    attrs.set("placeholder", "Settings");
    translateDocument(doc, locale);
    assert.equal(doc.documentElement.lang, locale);
    assert.equal(label.data, settings);
    assert.equal(script.data, "Stop");
    assert.equal(attrs.get("aria-label"), voice);
    assert.equal(attrs.get("title"), settings);
    assert.equal(attrs.get("placeholder"), settings);
    assert.equal(attrs.get("value"), "Settings");
  }
});

test("launch-at-login preferences are localized without changing the English copy", () => {
  const html = require("node:fs").readFileSync(
    require.resolve("../app/bar.html"),
    "utf8",
  );
  const labels = [
    /<label\b[^>]*\bfor="startAtLogin"[^>]*>([^<]+)<input/,
    /<p id="loginHint">([^<]+)<\/p>/,
    /<p id="loginUnavailable" hidden>([^<]+)<\/p>/,
  ].map((pattern) => html.match(pattern)[1].trim().replace(/\s+/g, " "));
  const expected = {
    en: [
      "Start OpenDive at login",
      "Opens quietly in the tray with the shortcut ready. The microphone and screen stay off until you ask. Quit closes OpenDive until the next login or launch.",
      "Available in the installed app. Use an OS launcher shortcut to open OpenDive from a closed state.",
    ],
    ko: [
      "로그인할 때 OpenDive 시작",
      "OpenDive가 트레이에서 조용히 시작되며 단축키를 바로 사용할 수 있습니다. 사용자가 요청하기 전에는 마이크와 화면 공유가 꺼져 있습니다. 종료하면 다음에 로그인하거나 앱을 실행할 때까지 OpenDive가 닫혀 있습니다.",
      "설치된 앱에서 사용할 수 있습니다. OpenDive가 종료된 상태에서는 운영체제의 앱 실행 바로가기로 열 수 있습니다.",
    ],
    "zh-Hans": [
      "登录系统时启动 OpenDive",
      "OpenDive 会在系统托盘中静默启动，快捷键可立即使用。麦克风和屏幕共享在你主动发起请求前保持关闭。退出后，OpenDive 会保持关闭，直到下次登录或手动启动。",
      "仅已安装的应用支持此选项。OpenDive 已退出时，可以通过操作系统的启动快捷方式重新打开。",
    ],
    "zh-Hant": [
      "登入系統時啟動 OpenDive",
      "OpenDive 會在系統匣中靜默啟動，快速鍵可立即使用。麥克風與螢幕分享在你主動提出請求前保持關閉。結束程式後，OpenDive 會保持關閉，直到下次登入或手動啟動。",
      "僅已安裝的應用程式支援此選項。OpenDive 已結束時，可以透過作業系統的啟動捷徑重新開啟。",
    ],
  };
  for (const [locale, copy] of Object.entries(expected))
    assert.deepEqual(
      labels.map((label) => translate(locale, label)),
      copy,
      locale,
    );
});

test("French locale detection and explicit UI language overrides resolve predictably", () => {
  for (const locale of ["fr", "fr-FR", "fr_CA", "FR"])
    assert.equal(language(locale), "fr");
  assert.equal(uiLanguageCode("zh-Hans"), "zh-Hans");
  assert.equal(uiLanguageCode("unknown"), "auto");
  assert.equal(resolveLocale("auto", "zh-CN"), "zh-Hans");
  assert.equal(resolveLocale("auto", "fr-FR"), "fr");
  assert.equal(resolveLocale("en", "zh-CN"), "en");
  assert.equal(resolveLocale("zh-Hans", "en-US"), "zh-Hans");
  assert.equal(messagesFor("en"), null);
  assert.ok(messagesFor("zh-Hans"));
  assert.ok(messagesFor("fr"));
});

test("translateDocument supports live switching between languages and ignores runtime data", () => {
  const label = {
    data: "  Settings\n",
    parentElement: { closest: () => null },
  };
  const dynamic = {
    data: "OpenDive",
    parentElement: { closest: () => null },
  };
  const skipped = {
    data: "Ready",
    parentElement: { closest: (sel) => sel.includes("data-i18n-skip") },
  };
  const runtimeNodes = [];
  const attrs = new Map([["title", "Settings"]]);
  const element = {
    closest: () => null,
    hasAttribute: (name) => attrs.has(name),
    setAttribute: (name, value) => attrs.set(name, value),
    getAttribute: (name) => attrs.get(name),
  };
  const doc = {
    documentElement: {},
    body: {},
    createTreeWalker: () => {
      const nodes = [label, dynamic, skipped, ...runtimeNodes];
      return { nextNode: () => nodes.shift() };
    },
    querySelectorAll: () => [element],
  };
  translateDocument(doc, "zh-Hans");
  assert.equal(label.data, "设置");
  assert.equal(attrs.get("title"), "设置");
  assert.equal(skipped.data, "Ready");
  // Simulate runtime data added after initial load (e.g., installed app "Cursor"
  // or driver output "Ready") and a static node overwritten by a script.
  dynamic.data = "OpenDive 1.11.6";
  const appName = { data: "Cursor", parentElement: { closest: () => null } };
  const driverOut = { data: "Ready", parentElement: { closest: () => null } };
  runtimeNodes.push(appName, driverOut);
  translateDocument(doc, "fr");
  assert.equal(label.data, "Réglages");
  assert.equal(attrs.get("title"), "Réglages");
  assert.equal(dynamic.data, "OpenDive 1.11.6");
  assert.equal(appName.data, "Cursor");
  assert.equal(driverOut.data, "Ready");
  translateDocument(doc, "zh-Hans");
  assert.equal(label.data, "设置");
  assert.equal(appName.data, "Cursor");
  assert.equal(driverOut.data, "Ready");
  translateDocument(doc, "en");
  assert.equal(label.data, "  Settings\n");
  assert.equal(attrs.get("title"), "Settings");
  assert.equal(dynamic.data, "OpenDive 1.11.6");
});

test("all locale catalogs share identical keys and preserve interpolation placeholders", () => {
  const locales = ["zh-Hans", "zh-Hant", "ko", "fr"];
  const dicts = Object.fromEntries(
    locales.map((code) => [code, messagesFor(code)]),
  );
  const reference = Object.keys(dicts["zh-Hans"]).sort();
  for (const code of locales) {
    assert.deepEqual(
      Object.keys(dicts[code]).sort(),
      reference,
      `${code} keys should match zh-Hans`,
    );
    for (const [key, value] of Object.entries(dicts[code])) {
      assert.equal(typeof value, "string", `${code}:${key}`);
      assert.ok(value.length > 0, `${code}:${key} should not be empty`);
      const expectedTokens = [...key.matchAll(/\{([a-z]+)\}/g)]
        .map((m) => m[1])
        .sort();
      const actualTokens = [...value.matchAll(/\{([a-z]+)\}/g)]
        .map((m) => m[1])
        .sort();
      assert.deepEqual(
        actualTokens,
        expectedTokens,
        `${code}:${key} placeholder mismatch`,
      );
    }
  }
});

test("all static HTML strings and tr() literals have translations in every locale", () => {
  const zhHans = messagesFor("zh-Hans");
  const skipHtml = new Set([
    "OpenDive",
    "OpenDive · Cua Driver",
    "Cua Driver",
    "Gemini Live · Google AI Studio",
    "Live Realtime · OpenRouter",
    "OpenAI API · Realtime",
    "OpenRouter API",
    "TrustedRouter API",
    "Vercel AI Gateway",
    "DeepSeek API",
    "MonstarX Studio",
    "Ollama",
    "Gemini 3.8 Flash-Lite TTS",
    "Gemini 3.8 Flash TTS",
    "GPT Realtime 2.1 Mini",
    "GPT Realtime 2.1",
    "https://gateway.example.com/v1",
    "sk-…",
    "English",
    "Français",
  ]);
  const missing = [];
  for (const rel of ["../app/bar.html", "../app/studio.html"]) {
    const file = path.join(__dirname, rel);
    const doc = parse5.parse(fs.readFileSync(file, "utf8"));
    const walk = (node, skip) => {
      if (["script", "style", "code"].includes(node.nodeName)) skip = true;
      if (node.nodeName === "#text" && !skip) {
        const key = node.value.trim().replace(/\s+/g, " ");
        if (
          key &&
          /[A-Za-z]/.test(key) &&
          !skipHtml.has(key) &&
          !Object.hasOwn(zhHans, key)
        )
          missing.push(`${rel}: ${key}`);
      }
      if (node.attrs && !skip) {
        for (const attr of node.attrs) {
          if (
            ["title", "aria-label", "placeholder", "label"].includes(attr.name)
          ) {
            const key = attr.value;
            if (
              key &&
              /[A-Za-z]/.test(key) &&
              !skipHtml.has(key) &&
              !Object.hasOwn(zhHans, key)
            )
              missing.push(`${rel} [${attr.name}]: ${key}`);
          }
        }
      }
      if (node.childNodes)
        for (const child of node.childNodes) walk(child, skip);
    };
    walk(doc, false);
  }
  const appDir = path.join(__dirname, "../app");
  const walkJs = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkJs(full);
      else if (entry.name.endsWith(".js") && entry.name !== "i18n.js") {
        const src = fs.readFileSync(full, "utf8");
        const re = /\b(?:this\.)?tr\(\s*(["'])((?:\\.|(?!\1).)*)\1/g;
        let m;
        while ((m = re.exec(src))) {
          const key = m[2];
          if (/[A-Za-z]/.test(key) && !Object.hasOwn(zhHans, key))
            missing.push(`${path.relative(appDir, full)}: ${key}`);
        }
      }
    }
  };
  walkJs(appDir);
  assert.deepEqual(
    missing,
    [],
    "Missing localized strings:\n" + missing.join("\n"),
  );
});
