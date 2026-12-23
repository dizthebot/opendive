// This exercise only advances local UI state. It has no desktop, model,
// microphone or screen connection, including when a real provider is selected.
const practiceDemo = (() => {
  const i18n = typeof require === "function" ? require("./i18n") : null;
  function localize(locale, text, values = {}) {
    if (typeof tr === "function" && locale == null) return tr(text, values);
    if (i18n) return i18n.translate(locale, text, values);
    if (typeof translate === "function") return translate(locale, text, values);
    return text.replace(/\{([a-z]+)\}/g, (token, key) =>
      Object.hasOwn(values, key) ? String(values[key]) : token,
    );
  }
  function disclosure(provider, live, localeOrFr, model = "") {
    const locale =
      typeof localeOrFr === "boolean" ? (localeOrFr ? "fr" : "en") : localeOrFr;
    const t = (text, values) => localize(locale, text, values);
    if (provider === "chatgpt" && live)
      return t(
        "GPT-Live streams your mic and main screen to OpenAI. Mute keeps video on. Stop ends sharing. API charges apply.",
      );
    if (["studio", "ollama", "minicpm"].includes(provider))
      return t(
        "Local models can process requests on this device. Check that your server uses a local model before sharing your screen.",
      );
    const service = {
      gemini: "Google",
      routerlive: model.startsWith("openai/")
        ? t("OpenRouter and OpenAI")
        : t("OpenRouter and Google"),
      api: "OpenAI",
    }[provider];
    if (service)
      return t(
        "Live voice shares microphone audio and screen images with {service}. Stop ends sharing.",
        { service },
      );
    const recipient =
      {
        chatgpt: "ChatGPT",
        vercel: "Vercel",
        openrouter: "OpenRouter",
        trustedrouter: "TrustedRouter",
        deepseek: "DeepSeek",
      }[provider] || t("your server");
    return t(
      "Real requests may send text, screen images or audio to {recipient} and its model providers.",
      { recipient },
    );
  }

  function setup(locale) {
    const t = (text, values) =>
      typeof tr === "function"
        ? tr(text, values)
        : localize(locale || "en", text, values);
    const launch = $("tryPractice");
    const dialog = $("practice");
    if (dialog.open) dialog.close();
    launch.textContent = t("Try an offline demo");
    launch.onclick = () => {
      dialog.replaceChildren();
      const add = (parent, tag, label, cls) => {
        const node = document.createElement(tag);
        if (tag === "button") node.type = "button";
        if (cls) node.className = cls;
        if (label) node.textContent = label;
        parent.append(node);
        return node;
      };
      const heading = add(dialog, "div", "", "row");
      add(heading, "strong", t("Offline practice")).id = "practiceTitle";
      const close = add(heading, "button", "×");
      close.setAttribute("aria-label", t("Close"));
      add(
        dialog,
        "p",
        t("Scripted example. No key, microphone or screen access."),
      );
      const modes = add(dialog, "div", "", "practiceModes");
      modes.setAttribute("role", "group");
      modes.setAttribute("aria-label", t("Practice mode"));
      const scene = add(dialog, "div", "", "practiceScene");
      const request = add(scene, "div", "", "practiceRequest");
      const icon = add(request, "img");
      icon.src = "../assets/icon.svg";
      icon.alt = "";
      add(request, "span", t("“Find Mia in Contacts.”"));
      const card = add(scene, "div", "", "practiceCard");
      add(card, "strong", t("Contacts"));
      const controls = add(card, "div", "", "practiceControls");
      const field = add(controls, "button");
      const search = add(controls, "button", t("Search"));
      const result = add(card, "div");
      const pointer = add(controls, "div", "", "practicePointer");
      pointer.setAttribute("aria-hidden", "true");
      const caption = add(dialog, "div", "", "practiceCaption");
      caption.setAttribute("role", "status");
      const actions = add(dialog, "div", "", "row");
      add(actions, "kbd", t("Esc to stop"));
      const run = add(actions, "button", "", "primary");
      const privacy = add(dialog, "p", "", "practiceDisclosure");
      add(privacy, "strong", t("Outside this demo"));
      add(
        privacy,
        "span",
        disclosure(
          $("provider").value,
          $("liveVideo").checked,
          typeof tr === "function" ? null : locale || "en",
          $("modelList")?.value,
        ),
      );

      const options = [
        [t("Dry run"), t("Preview the steps without changing anything.")],
        [t("Background"), t("Look up Mia in the selected window only.")],
        [
          t("Drive"),
          t("Drive uses your real pointer. Here it stays inside the demo."),
        ],
        [
          t("Guide"),
          t("Follow the pointer and click the highlighted controls yourself."),
        ],
      ];
      let mode = 1,
        step = 0,
        timer;
      const buttons = options.map(([name], index) => {
        const button = add(modes, "button", name);
        button.onclick = () => {
          mode = index;
          render(0);
        };
        return button;
      });
      function render(next) {
        clearTimeout(timer);
        step = next;
        const preview = mode === 0;
        const guide = mode === 3;
        const done = step === 4;
        const active = step > 0 && !done;
        buttons.forEach((button, index) =>
          button.setAttribute("aria-pressed", String(index === mode)),
        );
        run.textContent = active ? t("Stop") : done ? t("Replay") : t("Try it");
        field.disabled = !guide || step !== 1;
        search.disabled = !guide || step !== 3;
        field.textContent = !preview && step >= 2 ? "Mia" : t("Name");
        result.textContent =
          done && !preview ? "✓  Mia Torres" : t("No search yet");
        const target = active && (step === 3 ? search : field);
        scene.dataset.target = !target
          ? "idle"
          : target === search
            ? "search"
            : "field";
        caption.textContent = [
          options[mode][1],
          guide ? t("Click Name to fill in Mia.") : t("Locate the name field."),
          preview ? t("Would type Mia.") : t("Entered Mia."),
          guide
            ? t("Click Search.")
            : preview
              ? t("Would click Search.")
              : t("Search contacts…"),
          preview
            ? t("Preview complete. No input sent.")
            : t("Found Mia Torres in Contacts."),
        ][step];
        if (!active) return;
        if (guide && step !== 2) target.focus();
        else
          timer = setTimeout(() => render(step + 1), step === 2 ? 750 : 1100);
      }
      field.onclick = () => render(2);
      search.onclick = () => {
        render(4);
        run.focus();
      };
      run.onclick = () => render(step && step !== 4 ? 0 : 1);
      const exit = () => {
        clearTimeout(timer);
        dialog.close();
        launch.focus();
      };
      close.onclick = exit;
      dialog.onclose = () => clearTimeout(timer);
      dialog.onkeydown = (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (step && step !== 4) {
          render(0);
          run.focus();
        } else exit();
      };
      render(0);
      dialog.showModal();
      run.focus();
    };
  }
  return { setup, disclosure };
})();
if (typeof module !== "undefined") module.exports = practiceDemo;
