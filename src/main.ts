import "./style.css";
import { build, toStl, PARTS, type Part, type Settings } from "./engine";
import { to3mf, bedSize, layFlat } from "./print";
import { SIZES, type System } from "./sizes";
import { Viewer, type Colorway } from "./viewer";

type Design = { system: System; size: string; color: string; settings: Settings };

const COLORWAYS: Record<string, Colorway> = {
  Cherry: { main: "#d01f33", overlay: "#8c0f20", accent: "#f3f1ec", laces: "#faf8f3", lining: "#1a2436", midsole: "#f3f1ec", outsole: "#3a5f9e", last: "#4fb3e8", tongue: "#d01f33" },
  Ember: { main: "#d9d4c7", overlay: "#e2502b", accent: "#1f2a37", laces: "#f7f4ec", lining: "#26303c", midsole: "#f6f3ea", outsole: "#c8431f", last: "#4fb3e8", tongue: "#d9d4c7" },
  Tidal: { main: "#2f5d73", overlay: "#173a4c", accent: "#e9b44c", laces: "#f2efe6", lining: "#122c3a", midsole: "#efeee8", outsole: "#e9b44c", last: "#4fb3e8", tongue: "#2f5d73" },
  Moss: { main: "#6c7a55", overlay: "#38442e", accent: "#d8c39a", laces: "#efe9d9", lining: "#2b3324", midsole: "#efe9da", outsole: "#7a5b3a", last: "#4fb3e8", tongue: "#6c7a55" },
  Bone: { main: "#ece7db", overlay: "#cfc7b6", accent: "#a89f8d", laces: "#ffffff", lining: "#8a8272", midsole: "#faf8f2", outsole: "#b98d5f", last: "#4fb3e8", tongue: "#ece7db" },
  Night: { main: "#2a2c33", overlay: "#15161a", accent: "#8f7cf0", laces: "#54575f", lining: "#0f1013", midsole: "#e8e8ec", outsole: "#1b1c21", last: "#4fb3e8", tongue: "#2a2c33" },
};

/** `room` is the smallest value that clears the foot, as a share of instep height. It matches engine/shoe.blood. */
type Slider = { key: keyof Settings; label: string; min: number; max: number; step?: number; room?: number };
const SLIDERS: Record<string, Slider[]> = {
  fit: [
    { key: "ball", label: "Ball width", min: 80, max: 125 },
    { key: "instep", label: "Instep height", min: 48, max: 88 },
    { key: "heel", label: "Heel width", min: 52, max: 90 },
  ],
  upper: [
    { key: "collar", label: "Collar height", min: 50, max: 110, room: 0.98 },
    { key: "toeBox", label: "Toe box height", min: 28, max: 52, room: 0.53 },
    { key: "wall", label: "Wall thickness", min: 1.2, max: 5, step: 0.1 },
  ],
  sole: [
    { key: "stack", label: "Heel height", min: 18, max: 50 },
    { key: "drop", label: "Heel-to-toe drop", min: 0, max: 14 },
    { key: "flare", label: "Heel flare", min: 0, max: 10 },
    { key: "lugs", label: "Tread depth", min: 0, max: 6, step: 0.2 },
  ],
  style: [{ key: "spring", label: "Toe spring", min: 0, max: 28 }],
};
const TREADS = ["Chevron", "Blocks", "Dots"];
const STORE = "sneaker-studio";
const LIBRARY = "sneaker-studio-designs";

const starter = (): Design => ({
  system: "US Men",
  size: "9",
  color: "Cherry",
  settings: {
    length: 270, ball: 100, instep: 66, heel: 69, wall: 1.6, toeBox: 38, collar: 70, flare: 3,
    stack: 25, drop: 9, spring: 14, lugs: 2.6, tread: 0, left: 0, gap: 0.3,
  },
});

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}) {
  const element = document.createElement(tag);
  Object.assign(element, props);
  return element;
}

let design = readDesign(stored(STORE)) ?? starter();
const visible: Record<Part, boolean> = { upper: true, midsole: true, outsole: true, last: false, tongue: true, laces: true };
const status = $("#status");
const viewer = new Viewer($("#view"));

// Saving -----------------------------------------------------------------------------------------

function stored(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function store(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // Private windows can block storage. The app still works without it.
  }
}

/** Keep only values we recognize, so an old or edited save can't break the app. */
function readDesign(saved: any): Design | null {
  const fresh = starter();
  if (!SIZES[saved?.system as System]?.some(([size]) => size === saved.size) || !COLORWAYS[saved.color]) return null;
  for (const key of Object.keys(fresh.settings) as (keyof Settings)[]) {
    if (Number.isFinite(saved.settings?.[key])) fresh.settings[key] = saved.settings[key];
  }
  return { ...fresh, system: saved.system, size: saved.size, color: saved.color };
}

// Building ---------------------------------------------------------------------------------------

let frame = 0;
let polish = 0;

/** Rebuild quickly while a slider moves, then again in full detail once it stops. */
function update() {
  cancelAnimationFrame(frame);
  clearTimeout(polish);
  frame = requestAnimationFrame(() => rebuild(false));
  polish = window.setTimeout(() => rebuild(true), 220);
}

function rebuild(fine: boolean) {
  try {
    const start = performance.now();
    let open = 0;
    let triangles = 0;
    let built = 0;
    let opening = 0;
    for (const part of PARTS) {
      if (!visible[part]) continue;
      built++;
      const mesh = build(design.settings, part, fine);
      open += mesh.openEdges;
      opening = mesh.opening;
      triangles += mesh.indices.length / 3;
      viewer.show(part, mesh);
    }
    if (built) $("#opening").textContent = `Opening ${Math.round(opening / 10)} cm around, laces out`;
    if (!fine) return;
    const time = Math.round(performance.now() - start);
    status.dataset.ok = String(open === 0);
    status.textContent = !built
      ? "All parts hidden"
      : open
        ? `${open} open edges: may not print`
        : `Watertight / ${triangles.toLocaleString()} tris / ${time} ms`;
    store(STORE, design);
  } catch (error) {
    status.dataset.ok = "false";
    status.textContent = `Couldn't build this shape: ${(error as Error).message}`;
  }
}

const isFine = () => $<HTMLSelectElement>("#quality").value === "high";

/** Single parts are made flat so they sit on the printer. They bend into shape when glued. */
const flat = (part: Part) => layFlat(part, build({ ...design.settings, spring: 0, drop: part === "midsole" ? design.settings.drop : 0 }, part, isFine()));

function exportStl(parts: Part[], name: string) {
  // One-piece prints need the parts to overlap slightly so the slicer joins them.
  const joined = { ...design.settings, gap: -0.4 };
  const meshes = parts.length > 1 ? parts.map((part) => build(joined, part, isFine())) : name === "last" ? [build(design.settings, "last", isFine())] : parts.map(flat);
  $("#saved").textContent = download(toStl(meshes), name, "stl");
}

async function exportColor() {
  $("#printed").textContent = "Coloring the parts...";
  await new Promise((done) => setTimeout(done, 30));
  const pieces = (["upper", "tongue", "midsole", "outsole"] as const).map((part) => ({ part, mesh: flat(part) }));
  const { file, palette } = await to3mf(pieces, COLORWAYS[design.color], Number($<HTMLSelectElement>("#filaments").value));
  const saved = download(file, "color", "3mf");
  $("#printed").replaceChildren(`${saved}. Load these filaments in order:`, make("br"), ...palette.map((color, i) => {
    const chip = make("span", { className: "chip", textContent: String(i + 1), title: color });
    chip.style.setProperty("--color", color);
    return chip;
  }), make("br"), `Biggest part needs a bed about ${bedSize(pieces.map(({ mesh }) => mesh))} mm square.`);
}

function download(file: Blob, name: string, type: string): string {
  const side = design.settings.left ? "left" : "right";
  const link = make("a", {
    href: URL.createObjectURL(file),
    download: `sneaker-${name}-${design.system.replace(" ", "-")}-${design.size}-${side}.${type}`.toLowerCase(),
  });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  return `Saved ${link.download} (${(file.size / 1e6).toFixed(1)} MB)`;
}

// Controls ---------------------------------------------------------------------------------------

const refresh: (() => void)[] = [];

function addSlider(group: HTMLElement, { key, label, min: lowest, max, step = 1, room = 0 }: Slider) {
  const id = `s-${key}`;
  const value = make("output");
  value.htmlFor.add(id);
  const input = make("input", { id, type: "range", max: String(max), step: String(step) });
  const row = make("div", { className: "slider" });
  const name = make("label", { htmlFor: id, textContent: label });
  row.append(name, value, input);
  group.append(row);
  const show = () => {
    const min = Math.max(lowest, Math.ceil(design.settings.instep * room));
    const now = (design.settings[key] = Math.max(min, design.settings[key]));
    input.min = String(min);
    input.value = String(now);
    value.textContent = `${Number(now.toFixed(1))} mm`;
    input.style.setProperty("--fill", `${((now - min) / (max - min)) * 100}%`);
  };
  input.addEventListener("input", () => {
    design.settings[key] = Number(input.value);
    if (key === "instep") refresh.forEach((run) => run()); // Other limits depend on the instep.
    show();
    checkFit();
    update();
  });
  refresh.push(show);
}

/** A row of buttons where one is always pressed. */
function addChoice(box: HTMLElement, options: string[], current: () => string, pick: (option: string) => void) {
  const buttons = options.map((option) => {
    const button = make("button", { type: "button", textContent: option });
    button.addEventListener("click", () => {
      pick(option);
      refresh.forEach((run) => run());
    });
    return button;
  });
  box.append(...buttons);
  refresh.push(() => buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === current()))));
}

for (const [group, sliders] of Object.entries(SLIDERS)) sliders.forEach((s) => addSlider($(`#${group}`), s));

const system = $<HTMLSelectElement>("#system");
const size = $<HTMLSelectElement>("#size");
system.append(...Object.keys(SIZES).map((name) => new Option(name)));

function chooseSize() {
  const [name, fit] = SIZES[design.system].find(([s]) => s === design.size) ?? SIZES[design.system][3];
  design.size = name;
  [design.settings.length, design.settings.ball, design.settings.instep, design.settings.heel] = fit;
  refresh.forEach((run) => run());
  update();
}
system.addEventListener("change", () => {
  design.system = system.value as System;
  chooseSize();
});
size.addEventListener("change", () => {
  design.size = size.value;
  chooseSize();
});
refresh.push(() => {
  system.value = design.system;
  size.replaceChildren(...SIZES[design.system].map(([name]) => new Option(name)));
  size.value = design.size;
});

addChoice($("#side"), ["Right", "Left"], () => (design.settings.left ? "Left" : "Right"), (option) => {
  design.settings.left = option === "Left" ? 1 : 0;
  update();
});
addChoice($("#tread"), TREADS, () => TREADS[design.settings.tread], (option) => {
  design.settings.tread = TREADS.indexOf(option);
  viewer.look("sole");
  update();
});

for (const [name, colors] of Object.entries(COLORWAYS)) {
  const button = make("button", { type: "button", title: name });
  const swatch = make("span");
  swatch.style.background = `linear-gradient(135deg, ${colors.main} 0 38%, ${colors.overlay} 38% 70%, ${colors.accent} 70%)`;
  button.append(swatch, name);
  button.addEventListener("click", () => {
    design.color = name;
    refresh.forEach((run) => run());
    store(STORE, design);
  });
  $("#colors").append(button);
  refresh.push(() => button.setAttribute("aria-pressed", String(design.color === name)));
}
refresh.push(() => viewer.setColors(COLORWAYS[design.color]));

for (const view of ["side", "top", "sole"] as const) $(`#look-${view}`).addEventListener("click", () => viewer.look(view));
const toggle = (id: string, run: (on: boolean) => void) => {
  const button = $(id);
  button.addEventListener("click", () => {
    const on = button.getAttribute("aria-pressed") !== "true";
    button.setAttribute("aria-pressed", String(on));
    run(on);
  });
};
toggle("#explode", (on) => viewer.explode(on));
toggle("#wire", (on) => viewer.setWireframe(on));
toggle("#spin", (on) => viewer.spin(on));
toggle("#foot", (on) => {
  visible.last = on;
  viewer.setVisible("last", on);
  viewer.setXray(on);
  update();
});

for (const part of ["laces", "tongue", "upper", "midsole", "outsole"] as const) {
  const name = part[0].toUpperCase() + part.slice(1);
  const button = make("button", { type: "button", id: `show-${part}`, title: `Show ${part}` });
  button.setAttribute("aria-label", `Show ${part}`);
  button.setAttribute("aria-pressed", "true");
  button.innerHTML = '<svg><use href="#i-eye" /></svg>';
  const row = make("div", { className: "part", textContent: name });
  row.append(button);
  $("#parts").append(row);
  toggle(`#show-${part}`, (on) => {
    visible[part] = on;
    button.querySelector("use")!.setAttribute("href", on ? "#i-eye" : "#i-off");
    viewer.setVisible(part, on);
    update();
  });
}

// Tabs -------------------------------------------------------------------------------------------

const tabs = [...document.querySelectorAll<HTMLButtonElement>("[role=tab]")];
function openTab(tab: HTMLButtonElement) {
  for (const other of tabs) {
    const on = other === tab;
    other.setAttribute("aria-selected", String(on));
    other.tabIndex = on ? 0 : -1;
    $(`#${other.getAttribute("aria-controls")}`).hidden = !on;
  }
}
tabs.forEach((tab, i) => {
  tab.addEventListener("click", () => openTab(tab));
  tab.addEventListener("keydown", (event) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const next = tabs[(i + step + tabs.length) % tabs.length];
    openTab(next);
    next.focus();
  });
});
openTab(tabs[0]);

// Fit check --------------------------------------------------------------------------------------

/** Compare the last with the standard measurements for the chosen size. */
function checkFit() {
  const { length, ball, instep, heel } = design.settings;
  const standard = SIZES[design.system].find(([name]) => name === design.size)![1];
  const changes = [["length", length], ["ball", ball], ["instep", instep], ["heel", heel]]
    .map(([name, value], i) => ({ name, by: Number(value) - standard[i] }))
    .filter(({ by }) => Math.abs(by) > 1)
    .map(({ name, by }) => `${name} ${by > 0 ? "+" : ""}${by} mm`);
  const box = $("#check");
  box.dataset.ok = String(!changes.length);
  box.querySelector("strong")!.textContent = changes.length ? "CUSTOM FIT" : "PASS";
  box.querySelector("p")!.textContent = changes.length
    ? `Against standard ${design.system} ${design.size}: ${changes.join(", ")}`
    : `Within 1 mm of standard ${design.system} ${design.size}`;
  box.querySelector("code")!.textContent = `L:${length} W:${ball} I:${instep} H:${heel}`;
  $("#size-box span").textContent = `L:${length}  W:${ball}  H:${instep}`;
}
refresh.push(checkFit);

// Saved designs ----------------------------------------------------------------------------------

type Saved = { name: string; design: Design };
let library: Saved[] = [];
const found = stored(LIBRARY);
for (const entry of Array.isArray(found) ? found : []) {
  const saved = readDesign(entry?.design);
  if (saved && typeof entry.name === "string") library.push({ name: entry.name, design: saved });
}

function listDesigns() {
  $("#designs").replaceChildren(
    ...library.map((entry) => {
      const open = make("button", { type: "button", textContent: entry.name, title: `Open ${entry.name}` });
      open.addEventListener("click", () => {
        design = structuredClone(entry.design);
        refresh.forEach((run) => run());
        update();
      });
      const remove = make("button", { type: "button", title: `Delete ${entry.name}` });
      remove.setAttribute("aria-label", `Delete ${entry.name}`);
      remove.innerHTML = '<svg><use href="#i-x" /></svg>';
      remove.addEventListener("click", () => {
        library = library.filter((other) => other !== entry);
        store(LIBRARY, library);
        listDesigns();
      });
      const row = make("li");
      row.append(open, remove);
      return row;
    }),
  );
}
listDesigns();

$("#save").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $<HTMLInputElement>("#name");
  const name = input.value.trim();
  if (!name) return input.focus();
  library = [{ name, design: structuredClone(design) }, ...library.filter((entry) => entry.name !== name)];
  const kept = store(LIBRARY, library);
  input.value = "";
  listDesigns();
  $("#saved").textContent = kept ? `Saved "${name}"` : `"${name}" will be lost when you close this page: storage is blocked.`;
});

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-export]")) {
  const name = button.dataset.export!;
  button.addEventListener("click", () => exportStl(name === "shoe" ? ["upper", "tongue", "midsole", "outsole"] : [name as Part], name));
}
$("#color-print").addEventListener("click", exportColor);
$("#reset").addEventListener("click", () => {
  design = starter();
  refresh.forEach((run) => run());
  viewer.look("side");
  update();
});

viewer.setVisible("last", false);
refresh.forEach((run) => run());
rebuild(true);
