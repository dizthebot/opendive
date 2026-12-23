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

const originalText = new WeakMap();
const originalAttrs = new WeakMap();

// Translates shipped HTML text nodes and UI attributes. Original English text
// is recorded per node so switching UI languages updates the DOM cleanly
// without overwriting values later replaced by dynamic scripts.
function translateDocument(doc, locale) {
  doc.documentElement.lang = locale;
  const hasMessages = Object.hasOwn(translations, locale);
  const nodes = doc.createTreeWalker(doc.body, 4);
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    if (node.parentElement?.closest("script, style")) continue;
    let record = originalText.get(node);
    if (!record || node.data !== record.last) {
      const key = node.data.trim().replace(/\s+/g, " ");
      record = { raw: node.data, key, last: node.data };
      originalText.set(node, record);
    }
    if (!record.key) continue;
    const next = hasMessages ? translate(locale, record.key) : record.raw;
    const value = hasMessages
      ? next !== record.key
        ? next
        : record.raw
      : record.raw;
    if (node.data !== value) node.data = value;
    record.last = node.data;
  }
  const attrs = ["title", "aria-label", "placeholder", "label"];
  for (const element of doc.querySelectorAll(
    "[title], [aria-label], [placeholder], optgroup[label]",
  )) {
    let saved = originalAttrs.get(element);
    if (!saved) {
      saved = Object.create(null);
      originalAttrs.set(element, saved);
    }
    for (const attr of attrs) {
      if (!element.hasAttribute(attr)) continue;
      const current = element.getAttribute(attr);
      let record = saved[attr];
      if (!record || current !== record.last) {
        record = { raw: current, last: current };
        saved[attr] = record;
      }
      const next = hasMessages ? translate(locale, record.raw) : record.raw;
      if (current !== next) element.setAttribute(attr, next);
      record.last = next;
    }
  }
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
