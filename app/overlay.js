dive.on("clear", () => document.body.replaceChildren());
const svgElement = (name) =>
  document.createElementNS("http://www.w3.org/2000/svg", name);
function stroke(el, s) {
  const svg = svgElement("svg");
  svg.setAttribute("viewBox", "0 0 1000 1000");
  svg.setAttribute("preserveAspectRatio", "none");
  const path = svgElement("polyline");
  path.setAttribute(
    "points",
    [s, ...s.points].map((p) => p.x + "," + p.y).join(" "),
  );
  path.setAttribute("vector-effect", "non-scaling-stroke");
  svg.append(path);
  el.append(svg);
}
dive.on("mark", (s) => {
  if (s.action === "caption") {
    let el = document.querySelector(".caption");
    if (!s.text) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.className = "caption";
      document.body.append(el);
    }
    el.dir = "auto";
    el.textContent = s.text;
    el.classList.toggle("streaming", Boolean(s.streaming));
    if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
      el.style.left = s.x + "px";
      el.style.top = s.y + "px";
    } else {
      el.style.left = "50%";
      el.style.top = "92px";
    }
    return;
  }
  if (s.action === "numbers") {
    document.body.replaceChildren(
      ...s.points.map(({ x, y }, i) => {
        const badge = document.createElement("div");
        badge.className = "number";
        badge.style.left = x + "px";
        badge.style.top = y + "px";
        badge.textContent = String(i + 1);
        return badge;
      }),
    );
    return;
  }
  const el = document.createElement("div");
  el.className = s.action;
  if (s.guide) {
    el.classList.add("guide");
    if (s.shape) el.classList.add(s.shape);
    if (s.color) el.style.setProperty("--ink", s.color);
    if (s.step) el.dataset.step = String(s.step);
    if (s.name) {
      for (const other of document.querySelectorAll(".guide")) {
        if (other.dataset.name === s.name) other.remove();
      }
      el.dataset.name = s.name;
    }
    // Keep a sequence of instructions legible, even if the model loops.
    const previous = document.querySelectorAll(".guide");
    if (previous.length >= 6) previous[0].remove();
  }
  Object.assign(el.style, {
    left: s.x / 10 + "vw",
    top: s.y / 10 + "vh",
    width: (s.w || 0) / 10 + "vw",
    height: (s.h || 0) / 10 + "vh",
  });
  if (s.action === "line") {
    const line = svgElement("svg");
    line.setAttribute("width", "100%");
    line.setAttribute("height", "100%");
    const segment = svgElement("line");
    segment.setAttribute("x2", "100%");
    segment.setAttribute("y2", "100%");
    segment.setAttribute("stroke", "var(--ink,#d94127)");
    segment.setAttribute("stroke-width", "5");
    line.append(segment);
    el.append(line);
  }
  document.body.append(el);
  if (s.action === "label") {
    placeLabel(el, s);
    if (s.guide && s.points) stroke(el, s);
    if (s.guide && s.shape === "arrow") {
      // Calculate the angle after projecting both axes onto this display.
      const dx = ((s.toX - s.x) * innerWidth) / 1000;
      const dy = ((s.toY - s.y) * innerHeight) / 1000;
      const arrow = document.createElement("i");
      arrow.style.width = Math.hypot(dx, dy) + "px";
      arrow.style.transform = "rotate(" + Math.atan2(dy, dx) + "rad)";
      el.append(arrow);
    }
    return;
  }
  if (s.text) {
    const label = document.createElement("span");
    label.dir = "auto";
    label.textContent = s.text;
    el.append(label);
    const b = label.getBoundingClientRect();
    label.style.left = Math.min(0, innerWidth - b.right - 8) + "px";
    label.style.top =
      (b.top < 0 ? 8 - b.top : Math.min(0, innerHeight - b.bottom - 8)) + "px";
  }
});
