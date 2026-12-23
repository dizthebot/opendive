const uiLocales = ["auto", "en", "zh-Hans", "zh-Hant", "ko", "fr"];

const translations = { __proto__: null };

if (typeof require === "function") {
  for (const code of ["ko", "zh-Hans", "zh-Hant", "fr"]) {
    translations[code] = require("./locales/" + code + ".json");
  }
}

function language(locale) {
  if (typeof locale !== "string") return "en";
  if (/^ko(?:[-_]|$)/i.test(locale)) return "ko";
  if (/^fr(?:[-_]|$)/i.test(locale)) return "fr";
  if (!/^zh(?:[-_]|$)/i.test(locale)) return "en";
  // A script subtag takes precedence over the region (e.g. zh-Hans-HK).
  return /^zh[-_](?:Hant|TW|HK|MO)(?:[-_]|$)/i.test(locale)
    ? "zh-Hant"
    : "zh-Hans";
}

function uiLanguageCode(value) {
  return typeof value === "string" && uiLocales.includes(value)
    ? value
    : "auto";
}

function resolveLocale(uiLang, systemLocale) {
  const chosen = uiLanguageCode(uiLang);
  return chosen === "auto" ? language(systemLocale) : chosen;
}

function messagesFor(locale) {
  const code = language(locale);
  return Object.hasOwn(translations, code) ? translations[code] : null;
}

function translate(locale, text, values = {}) {
  if (typeof text !== "string") return text;
  const messages = translations[locale];
  const message =
    messages && Object.hasOwn(messages, text) ? messages[text] : text;
  return message.replace(/\{([a-z]+)\}/g, (token, key) =>
    Object.hasOwn(values, key) ? String(values[key]) : token,
  );
}

const initializedDocs = new WeakSet();
const originalText = new WeakMap();
const originalAttrs = new WeakMap();
const skipSelector = "script, style, code, pre, [data-i18n-skip]";

// Translates shipped static HTML text nodes and UI attributes.
// Only nodes present during the initial document scan (outside skipped runtime
// regions) are tracked so later language switches never mutate runtime data
// such as installed app names, driver output, or model replies.
function translateDocument(doc, locale) {
  doc.documentElement.lang = locale;
  const firstPass = !initializedDocs.has(doc);
  const hasMessages = Object.hasOwn(translations, locale);
  const nodes = doc.createTreeWalker(doc.body, 4);
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    if (node.parentElement?.closest(skipSelector)) continue;
    let record = originalText.get(node);
    if (!record) {
      if (!firstPass) continue;
      const key = node.data.trim().replace(/\s+/g, " ");
      record = { raw: node.data, key, last: node.data };
      originalText.set(node, record);
    } else if (node.data !== record.last) {
      // A dynamic script overwrote this node; leave it alone unless the
      // caller explicitly reset it back to its original static text.
      if (node.data !== record.raw) continue;
      record.last = node.data;
    }
    if (!record.key) continue;
    const translated = hasMessages ? translate(locale, record.key) : record.raw;
    const value =
      hasMessages && translated !== record.key ? translated : record.raw;
    if (node.data !== value) node.data = value;
    record.last = node.data;
  }
  const attrs = ["title", "aria-label", "placeholder", "label"];
  for (const element of doc.querySelectorAll(
    "[title], [aria-label], [placeholder], optgroup[label]",
  )) {
    if (element.closest?.(skipSelector)) continue;
    let saved = originalAttrs.get(element);
    if (!saved) {
      if (!firstPass) continue;
      saved = Object.create(null);
      originalAttrs.set(element, saved);
    }
    for (const attr of attrs) {
      if (!element.hasAttribute(attr)) continue;
      const current = element.getAttribute(attr);
      let record = saved[attr];
      if (!record) {
        if (!firstPass) continue;
        record = { raw: current, last: current };
        saved[attr] = record;
      } else if (current !== record.last) {
        if (current !== record.raw) continue;
        record.last = current;
      }
      const next = hasMessages ? translate(locale, record.raw) : record.raw;
      if (current !== next) element.setAttribute(attr, next);
      record.last = next;
    }
  }
  initializedDocs.add(doc);
}

let uiLanguage = "en";
function tr(text, values) {
  return translate(uiLanguage, text, values);
}

function setUiLanguage(locale, messages) {
  uiLanguage = language(locale);
  if (messages && typeof messages === "object" && uiLanguage !== "en") {
    translations[uiLanguage] = messages;
  }
  if (typeof document !== "undefined") translateDocument(document, uiLanguage);
}

if (typeof module !== "undefined")
  module.exports = {
    language,
    uiLocales,
    uiLanguageCode,
    resolveLocale,
    messagesFor,
    translate,
    translateDocument,
  };
