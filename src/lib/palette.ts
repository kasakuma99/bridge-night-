// Colour themes for the UI kit window. Each one only swaps the kit tokens (see src/styles/palettes.css);
// the layout, bevels and fonts stay the same. The choice is saved per browser.

export const PALETTES = [
  { id: "olive", label: "Olive", swatch: "#4c5844", accent: "#c4b550" },
  { id: "slate", label: "Slate", swatch: "#4a5262", accent: "#e2b45a" },
  { id: "midnight", label: "Midnight", swatch: "#2d3b54", accent: "#7fd4c4" },
  { id: "graphite", label: "Graphite", swatch: "#3b3b3b", accent: "#f0a23a" },
  { id: "ember", label: "Ember", swatch: "#5a4438", accent: "#ecc874" },
] as const;

export type PaletteId = (typeof PALETTES)[number]["id"];

const KEY = "bn-palette";

export function getPalette(): PaletteId {
  try {
    const v = localStorage.getItem(KEY);
    if (PALETTES.some((p) => p.id === v)) return v as PaletteId;
  } catch {
    /* storage blocked: use the default */
  }
  return "olive";
}

export function applyPalette(id: PaletteId) {
  const root = document.documentElement;
  if (id === "olive") delete root.dataset.palette;
  else root.dataset.palette = id;
}

export function setPalette(id: PaletteId) {
  applyPalette(id);
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* storage blocked: the choice lasts until reload */
  }
}
