const { requestModel, transientDisconnect } = require("./live-recovery");
const {
  toolLimit,
  limitMessage,
  unconfirmed,
  skipped,
} = require("./turn-result");
const native = require("./driver-tools");
const { conversation, remember, scopedHistory } = require("./conversation");
const { Speech, noTranscript, beginUtterance } = require("./speech");
const { readMessage, IncompleteResponseError } = require("./chat-stream");
const { instructions } = require("./realtime");
const { tool, validate, LocalCommands } = require("./commands");

// This check only adds a hint to the displayed answer. Some gateways leave
// a closing tool tag and an extra brace after the JSON. Never dispatch it.
function desktopAsText(content) {
  const text = content.trim();
  if (!text.startsWith("{") && !text.startsWith("<tool_call>")) return false;
  try {
    const plan = JSON.parse(
      text.replace(/^<tool_call>/, "").replace(/}}?\s*<\/tool_call>$/, "}"),
    );
    if (Object.keys(plan).length !== 1) return false;
    validate(plan.steps);
    return true;
  } catch {
    return false;
  }
}

// A rejected request can quote the Authorization header, for example when the
// key contains a line break. Match only known causes. Never show the raw error.
function requestFailure(error) {
  if (error?.name === "TimeoutError") return "{provider} timed out. Try again.";
  if (error instanceof IncompleteResponseError)
    return "The response from {provider} ended early. Check your connection.";
  switch (error?.cause?.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "Could not resolve {provider}. Check your network and DNS.";
    case "ECONNREFUSED":
      return "The {provider} connection was refused. Check your network or proxy settings.";
    case "ENETUNREACH":
    case "EHOSTUNREACH":
    case "ENETDOWN":
    case "ETIMEDOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
      return "Could not reach {provider}. Check your network or proxy settings.";
    case "CERT_NOT_YET_VALID":
    case "CERT_HAS_EXPIRED":
    case "CERT_REVOKED":
    case "CERT_UNTRUSTED":
    case "CERT_REJECTED":
    case "CERT_SIGNATURE_FAILURE":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_GET_ISSUER_CERT":
    case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return "Could not verify the {provider} server certificate. Check your device clock or contact your network administrator.";
    default:
      return "{provider} request failed. Check your network and API key.";
  }
}

class ChatCompletions {
  constructor(key, callbacks, request = fetch) {
    Object.assign(this, callbacks);
    this.shortcuts ??= new LocalCommands();
    this.key = key;
    this.request = request;
    this.history = [];
    this.rate = this.constructor.rate;
    this.speech = new Speech(
      () => beginUtterance(this),
      (audio, pending, revision) => this.ask(null, audio, pending, revision),
      this.prepare,
      this.rate,
    );
  }
  audio(data) {
    if (!this.closed) this.speech.push(data);
  }
  async ask(text, audio, pending, revision) {
    if (this.closed) return;
    this.turn?.abort();
    if (!audio && this.speech.recognize) this.speech.reset();
    const { label } = this.constructor;
    const endpoint = this.constructor.endpoint ?? this.endpoint;
    const turn = new AbortController();
    this.turn = turn;
    try {
      if (audio && this.speech.recognize) {
        this.arm();
        this.status("Transcribing locally…");
        text = await this.speech.transcript(audio, pending);
        if (turn.signal.aborted || text === null) return;
        if (!text) return noTranscript(this);
        this.partial?.(text);
        if (revision) text = revision(text);
        this.goalKnown?.(text);
        const workflow = this.workflow?.(text);
        if (workflow) {
          const result = await workflow;
          if (!turn.signal.aborted) this.done(result);
          return;
        }
        const step = this.shortcuts.match(text, this.language);
        const numbered = this.numbers?.(text);
        if (numbered) {
          const result = await numbered;
          if (!turn.signal.aborted) this.done(result);
          return;
        }
        if (step) {
          const result = await this.act(validate([step]), true);
          if (turn.signal.aborted) return;
          this.shortcuts.completed(step);
          this.done(result || "Done · " + text);
          return;
        }
        if (this.point && (await this.point(text))) {
          if (!turn.signal.aborted) this.done("Marked");
          return;
        }
        if (turn.signal.aborted) return;
        audio = null;
      }
      const history = scopedHistory(this);
      const dialogue = !audio && conversation(text, history, this.preferences);
      const messages = dialogue || [
        { role: "system", content: instructions + "\n" + this.preferences },
        ...history,
      ];
      const prompt = audio
        ? {
            type: "input_audio",
            input_audio: { format: "wav", data: audio.split(",")[1] },
          }
        : { type: "text", text };

      let review;
      const seen = new Set();
      for (let i = 0; ; i++) {
        this.arm();
        if (!dialogue) {
          this.status("Looking…");
          const url = await this.frame();
          if (turn.signal.aborted) return;
          const hint = this.observe && (await this.observe(url));
          if (turn.signal.aborted) return;
          const content = [
            i
              ? {
                  type: "text",
                  text: review || "Updated screen after your actions.",
                }
              : prompt,
            ...(hint ? [{ type: "text", text: hint }] : []),
            { type: "image_url", image_url: { url } },
          ];
          review = undefined;
          messages.push({ role: "user", content });
        }
        const tools = dialogue
          ? []
          : (await (this.nativeCatalog?.current?.() ?? this.nativeCatalog)) || [
              tool,
            ];
        if (turn.signal.aborted) return;
        this.status("Thinking…");
        const requestSignal = AbortSignal.any([
          turn.signal,
          AbortSignal.timeout(90000),
        ]);
        this.onModelRequest?.();
        const res = await requestModel(this.request, endpoint, {
          method: "POST",
          redirect: "error",
          signal: requestSignal,
          headers: {
            ...(this.key ? { Authorization: "Bearer " + this.key } : {}),
            "Content-Type": "application/json",
            ...this.constructor.headers,
          },
          body: JSON.stringify({
            model: this.model,
            ...(this.constructor.stream ? { stream: true } : {}),
            messages,
            tools: dialogue
              ? undefined
              : tools.map(({ type, ...fn }) => ({ type, function: fn })),
            ...this.options?.(),
          }),
        }).catch((e) => {
          throw Object.assign(Error(this.failure(e)), {
            disconnected:
              transientDisconnect(e.cause?.code) || e.name === "TimeoutError",
          });
        });
        if (!res.ok)
          throw Error(
            {
              401: "Check your " + label + " API key.",
              402: label + " needs more credits.",
              429: label + " rate limit reached. Try again shortly.",
            }[res.status] ||
              label + " returned " + res.status + ". Check model availability.",
          );
        const message = await readMessage(
          res,
          requestSignal,
          (partial) => {
            if (!turn.signal.aborted) this.status(partial, true);
          },
          label,
          this.usage,
        );
        if (turn.signal.aborted) return;
        if (!message) throw Error("No response from " + label + ".");
        if (!message.tool_calls?.length) {
          if (typeof message.content !== "string" || !message.content.trim())
            return unconfirmed(this, seen.size);

          if (
            !dialogue &&
            seen.size &&
            seen.size < toolLimit(this) &&
            (review = this.reviewCompletion?.())
          ) {
            // Replace the previous observation. A draft answer is neither
            // execution evidence nor a user instruction.
            messages.pop();
            continue;
          }
          let answer = message.content;
          if (!dialogue && desktopAsText(answer)) {
            const hint =
              "These steps came back as text and didn’t run. Choose a model that supports native tool calls.";
            answer += "\n\n" + (this.tr?.(hint) ?? hint);
          }
          remember(this, text, message.content, answer);
          return;
        }
        const calls = message.tool_calls;
        if (seen.size + calls.length > toolLimit(this))
          throw Error(limitMessage);
        if (dialogue || !Array.isArray(calls))
          throw Error("Unsupported tool request.");
        // Validate the entire response before the first input. Subsequent
        // tools were planned against the same snapshot. Request a fresh plan
        // rather than applying stale coordinates or discarding the turn.
        const batches = calls.map((call) => {
          if (!call?.id || !native.supports(tools, call.function?.name))
            throw Error("Unsupported tool request.");
          if (typeof call.id !== "string" || seen.has(call.id))
            throw Error("Paused · Duplicate tool request.");
          seen.add(call.id);
          let parsed;
          try {
            parsed = JSON.parse(call.function.arguments);
          } catch {
            throw Error("Invalid tool arguments from " + label + ".");
          }
          return native.plan(tools, call.function.name, parsed, this.defer);
        });
        const rejection = batches.find((b) => b.feedback)?.feedback;
        const result = rejection || (await this.act(batches[0].steps));
        if (turn.signal.aborted) return;
        const unsent = batches
          .slice(rejection ? 0 : 1)
          .flatMap((b) => b.steps || []);
        if (unsent.length) this.defer?.(unsent);
        messages.at(-1).content.splice(1);
        messages.push(
          message,
          ...calls.map((call, index) => ({
            role: "tool",
            tool_call_id: call.id,
            content: index ? skipped : result || "Executed",
          })),
        );
      }
    } catch (e) {
      if (turn.signal.aborted) return;
      this.fail(
        e?.name === "TimeoutError" || e instanceof IncompleteResponseError
          ? this.failure(e)
          : e.message,
        e.disconnected === true ||
          e instanceof IncompleteResponseError ||
          e.name === "TimeoutError",
      );
    }
  }
  failure(error) {
    const text = requestFailure(error);
    const values = { provider: this.constructor.label };
    return (
      this.tr?.(text, values) ?? text.replace("{provider}", values.provider)
    );
  }
  interrupt() {
    this.turn?.abort();
    this.speech.reset();
    this.cancel();
  }
  close() {
    this.closed = true;
    this.turn?.abort();
    this.speech.reset();
    this.history = [];
  }
  fail(message, disconnected = false) {
    if (this.closed) return;
    this.close();
    this.error(message, disconnected);
  }
}
module.exports = ChatCompletions;
