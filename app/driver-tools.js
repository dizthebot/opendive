// Adapt the installed MCP catalog to providers' function declarations.
// Cua owns the action schemas, selectors, preconditions and execution.
const { tool, validate, modelSteps, planFeedback } = require("./commands");
const tokenTools = [
  "click",
  "right_click",
  "double_click",
  "type_text",
  "press_key",
  "hotkey",
  "set_value",
  "scroll",
];
const tokenFields = [
  "element_token",
  "ui_tree_revision",
  "key",
  "keys",
  "text",
  "value",
  "direction",
  "amount",
];
const direct = {
  list_apps: [
    "List installed apps to find the exact display name before launch.",
    "",
  ],
  bring_to_front: [
    "Activate the identified application window.",
    "pid window_id",
  ],
  set_window_frame: [
    "Move or resize the identified window in screen pixels.",
    "pid window_id x y width height",
  ],
  invoke_menu: [
    "Invoke a menu path in an identified window.",
    "pid window_id path",
  ],
  get_screen_size: ["Read the physical desktop dimensions.", ""],

  get_browser_state: [
    "Inspect a connected browser. First bind with pid + window_id. Then read one tab with target_id + tab_id for fresh refs. Never set up a browser automatically.",
    "pid window_id target_id tab_id",
  ],
  browser_click: [
    "Click one fresh ref in the bound tab. Trusted background input only.",
    "target_id tab_id ref",
  ],
  browser_type: [
    "Enter text in a fresh editable ref in the bound tab.",
    "target_id tab_id ref text replace",
  ],
  browser_select: [
    "Select an option in the bound tab by label or value.",
    "target_id tab_id ref label value",
  ],
  browser_navigate: [
    "Navigate a bound tab to a user-requested public HTTPS URL.",
    "target_id tab_id url",
  ],
  list_windows: [
    "Find a window ID and PID for an application. Prefer a known ID.",
    "app pid on_screen_only",
  ],
  get_window_state: [
    "Inspect one window's accessibility tree and fresh element tokens. Narrow with query.",
    "pid window_id query max_elements max_depth",
  ],
  verify_state: [
    "Check the final requested effect in a specific window. Use element.selector.label_contains or role with exists:true or value_equals. An unknown predicate cannot confirm success.",
    "pid window_id expect timeout_ms stable_samples",
  ],
  run_steps: [
    "For consecutive, predictable actions in one known window. This can briefly activate it. Use fresh controls from get_window_state. End the batch before navigation, an unknown result or a decision. Never include a speculative follow-up. For clicks set only args.name and args.role OR only args.element_token. Never combine them. Use desktop for coordinates and drags. Use pid and window_id alone if known. Otherwise use app or window. Use wait_for for preconditions. Only set expect when the new result is known. Omit expect when a button may change or disappear. Stops on failure. Never retry a sent step.",
    "app window pid window_id steps",
  ],
};
for (const name of tokenTools)
  direct[name] = [
    "Use " +
      name +
      " on a fresh element_token from get_window_state. Use desktop for normalized coordinates.",
    tokenFields.join(" "),
  ];
// Do not rewrite an insertion into a whole-field replacement. The model
// knows which effect was requested, the driver knows which tools exist.
function editGuidance(tools) {
  const names =
    tools.get("run_steps")?.inputSchema?.properties?.steps?.items?.properties
      ?.tool?.enum;
  if (
    !names?.includes("set_value") ||
    !tools.get("set_value")?.inputSchema?.properties?.value
  )
    return "";
  return " For an explicit whole-field replacement on a control offering set_value, use set_value with args.value directly, without a focus click. Verify the resulting value. Never use it to insert or append text.";
}
function definitions(tools, live = false, bound = false, autoBrowser = false) {
  if (bound === "browser") return require("./browser").definitions(tools, live);
  const result = [];
  if (autoBrowser && !bound)
    result.push(...require("./browser").definitions(tools, live, true));
  for (const [name, [description, keys]] of Object.entries(direct)) {
    if (autoBrowser && Object.hasOwn(require("./browser").fields, name))
      continue;
    if (bound && !require("./workspace").actions.includes(name)) continue;
    const schema = tools?.get(name)?.inputSchema;
    if (!schema?.properties) continue;
    const token = tokenTools.includes(name);
    if (token && !schema.properties.delivery_mode?.enum?.includes("foreground"))
      continue;
    const required = token
      ? [...new Set(["element_token", ...(schema.required || [])])]
      : schema.required || [];
    const fields = keys
      .split(" ")
      .filter((k) => !bound || !["app", "window"].includes(k));
    if (required.some((k) => !fields.includes(k) || !schema.properties[k]))
      continue;
    const properties = Object.fromEntries(
      fields
        .filter((k) => schema.properties[k])
        .map((k) => {
          const field = schema.properties[k];
          if (!live) return [k, field];
          const { description: _, ...compact } = field;
          return [k, compact];
        }),
    );
    if (name === "run_steps") {
      const item = properties.steps?.items?.properties;
      if (!item?.tool?.enum || !item.args) continue;
      // Expand otherwise opaque objects for models that require concrete fields.
      const names = item.tool.enum.filter(
        (n) => tools.has(n) && !["drag", "move_cursor"].includes(n),
      );
      if (!names.length) continue;
      const args = {};
      for (const n of names) {
        const props = tools.get(n)?.inputSchema?.properties || {};
        for (const k of [
          "key",
          "keys",
          "text",
          "value",
          "element_token",
          "ui_tree_revision",
          "direction",
          "amount",
        ]) {
          if (props[k]) {
            const { description: _, ...field } = props[k];
            args[k] = field;
          }
        }
      }
      const string = { type: "string" },
        integer = { type: "integer" };
      const selector = { role: string, name: string };
      const check = {
        type: "object",
        description:
          "Identify the observed element by role, name or text. A state flag alone is invalid.",
        properties: {
          ...selector,
          text: string,
          gone: { type: "boolean" },
          timeout_ms: integer,
        },
      };
      properties.steps = {
        type: "array",
        minItems: 1,
        maxItems: 64,
        items: {
          type: "object",
          required: ["tool", "args"],
          properties: {
            tool: { type: item.tool.type, enum: names },
            args: {
              type: "object",
              properties: { ...selector, nth: integer, ...args },
            },
            wait_for: check,
            ...(item.timeout_ms && {
              timeout_ms: { type: "integer", minimum: 0, maximum: 10000 },
            }),
            expect: {
              type: "array",
              items: {
                type: "object",
                description: check.description,
                properties: {
                  ...check.properties,
                  value_contains: string,
                  value: string,
                  selected: { type: "boolean" },
                  enabled: { type: "boolean" },
                },
              },
              maxItems: 4,
            },
          },
        },
      };
    }
    result.push({
      type: "function",
      name,
      description:
        bound && name === "run_steps"
          ? "Run background steps in the selected window only. Inspect it first. Use a fresh element_token or a role and name. Stop before a decision. Omit expect when the next state is uncertain. Inspect the returned observation to determine the result." +
            editGuidance(tools)
          : description,
      parameters: {
        type: "object",
        properties,
        required:
          name === "browser_click" ? ["target_id", "tab_id", "ref"] : required,
      },
    });
  }
  if (!bound) result.push(tool);
  return result;
}
function catalog(
  cua,
  live = false,
  budget = 1500,
  bound = false,
  autoBrowser = false,
) {
  if (!cua.available) return Promise.resolve(bound ? [] : [tool]);
  // A cold or unavailable driver shouldn't hold up the voice connection.
  // The desktop tool still connects on demand.
  let latest;
  const connection = cua.connect();
  connection.catch(() => {}); // an actual tool call reports startup failures
  const ready = (cua.discovery ?? connection)
    .then((tools) => definitions(tools, live, bound, autoBrowser))
    .catch(() => (bound ? [] : [tool]))
    .then((tools) => (latest = tools));
  if (bound) return ready;
  let timer;
  const fallback = new Promise((resolve) => {
    timer = setTimeout(() => resolve([tool]), budget);
    timer.unref();
  });
  // Only mutable providers can start with a partial catalog. Keep discovery
  // alive after the budget expires, without mutating any in-flight request.
  const initial = Promise.race([ready, fallback]).finally(() =>
    clearTimeout(timer),
  );
  return Object.assign(initial, { ready, current: () => latest ?? initial });
}
// An explicit catalog (including an empty scoped catalog) is authoritative.
// Guide and local-only callers can have a different desktop declaration.
const supports = (tools, name) =>
  tools ? tools.some((t) => t.name === name) : name === tool.name;

function actions(tools, name, args, defer, single = false) {
  if (!supports(tools, name)) throw Error("Unknown tool");
  if (name === tool.name) return modelSteps(args?.steps, single, defer);
  // Named calls skip desktop planning, alias rewriting and batch splitting.
  // Keep the existing internal envelope for the review, scope and replay
  // checks. Only modelTool can send it to the driver's MCP connection.
  if (!args || typeof args !== "object" || Array.isArray(args))
    throw Object.assign(Error("Invalid Cua arguments"), {
      code: "NAMED_TOOL_REQUIRED",
    });
  if (
    tokenTools.includes(name) &&
    (typeof args.element_token !== "string" ||
      !args.element_token.trim() ||
      Object.keys(args).some((k) => !tokenFields.includes(k)))
  ) {
    // Record only the known operation. Never retain a rejected token,
    // a scope override or any private fields from an invalid call.
    if (!single)
      defer?.([{ action: "cua", text: JSON.stringify({ tool: name }) }]);
    throw Object.assign(Error("Expected a fresh element token"), {
      code: "NATIVE_TOKEN_REQUIRED",
    });
  }
  return validate([
    { action: "cua", text: JSON.stringify({ tool: name, arguments: args }) },
  ]);
}
function plan(tools, name, args, defer) {
  try {
    return { steps: actions(tools, name, args, defer) };
  } catch (e) {
    return { feedback: planFeedback(e) };
  }
}
module.exports = {
  tokenTools,
  tokenFields,
  editGuidance,
  plan,
  catalog,
  definitions,
  supports,
  actions,
};
