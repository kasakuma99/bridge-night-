// Colour themes for the UI kit window (colour tokens in index.css + src/styles/palettes.css). Every theme uses the
// roomy layout (src/styles/roomy.css) except "Steam classic", the original kit look. The choice is saved per browser.

export const PALETTES = [
  { id: "steam", label: "Steam", swatch: "#4c5844", accent: "#c4b550", roomy: true },
  { id: "olive", label: "Steam classic", swatch: "#4c5844", accent: "#c4b550" },
  { id: "slate", label: "Slate", swatch: "#4a5262", accent: "#e2b45a", roomy: true },
  { id: "midnight", label: "Midnight", swatch: "#2d3b54", accent: "#7fd4c4", roomy: true },
  { id: "graphite", label: "Graphite", swatch: "#3b3b3b", accent: "#f0a23a", roomy: true },
  { id: "ember", label: "Ember", swatch: "#5a4438", accent: "#ecc874", roomy: true },
] as const;

export type PaletteId = (typeof PALETTES)[number]["id"];

const KEY = "bn-palette";
/** Steam colours on the roomy layout. */
const DEFAULT: PaletteId = "steam";

export function getPalette(): PaletteId {
  try {
    const v = localStorage.getItem(KEY);
    if (PALETTES.some((p) => p.id === v)) return v as PaletteId;
  } catch {
    /* storage blocked: use the default */
  }
  return DEFAULT;
}

export function applyPalette(id: PaletteId) {
  const root = document.documentElement;
  if (id === "olive") delete root.dataset.palette;
  else root.dataset.palette = id;
  // Every theme but Steam classic gets the roomy layout.
  if (PALETTES.find((p) => p.id === id && "roomy" in p)) root.dataset.look = "roomy";
  else delete root.dataset.look;
}

export function setPalette(id: PaletteId) {
  applyPalette(id);
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* storage blocked: the choice lasts until reload */
  }
}
