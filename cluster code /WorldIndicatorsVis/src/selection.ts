import { Selection } from "./types";

/*
 * Central selection state.
 * Every visualization calls onSelectionChange(...) once and redraws itself when the selection changes.
 * This is what links the Task 1 chart, the Task 2 map and the Task 3 clustering together.
 */

export const MAX_FEATURES = 5;  // Task 1: "scale up to 5 features"
export const MAX_COMPARE = 9;   // 1 focus country + 9 others = 10 spatial areas

let selection: Selection = { focus: "", compare: [], features: [] };
const listeners: ((s: Selection) => void)[] = [];

export function getSelection(): Selection {
  return selection;
}

export function onSelectionChange(listener: (s: Selection) => void): void {
  listeners.push(listener);
}

function update(next: Selection): void {
  selection = next;
  for (const listener of listeners) listener(selection);
}

export function setInitialSelection(s: Selection): void {
  update({ ...s, compare: s.compare.filter((c) => c !== s.focus).slice(0, MAX_COMPARE), features: s.features.slice(0, MAX_FEATURES) });
}

/**
 * Makes a country the focus (selected) country.
 * - If it was one of the compared countries, the two swap places: the old focus country takes its spot in the
 *   comparison, so no row disappears from the heatmap.
 * - Otherwise (picked on the map or in the dropdown) it simply replaces the old focus country; the comparison
 *   set stays exactly as the user built it.
 */
export function setFocus(iso3: string): void {
  if (iso3 === selection.focus) return;
  const compare = selection.compare.includes(iso3)
    ? selection.compare.map((c) => (c === iso3 ? selection.focus : c)).filter((c) => c !== "")
    : selection.compare;
  update({ ...selection, focus: iso3, compare });
}

/**
 * Replaces the selected and compared countries in one step (Task 3: "put this cluster in the heatmap", and its undo).
 * Features stay as they are.
 */
export function setCountries(focus: string, compare: string[]): void {
  update({ ...selection, focus, compare: compare.filter((c) => c !== focus).slice(0, MAX_COMPARE) });
}

/** Adds or removes a comparison country. Returns false if the limit is reached. */
export function toggleCompare(iso3: string): boolean {
  if (iso3 === selection.focus) return true;
  if (selection.compare.includes(iso3)) {
    update({ ...selection, compare: selection.compare.filter((c) => c !== iso3) });
    return true;
  }
  if (selection.compare.length >= MAX_COMPARE) return false;
  update({ ...selection, compare: [...selection.compare, iso3] });
  return true;
}

/** Adds or removes a feature. Returns false if the limit is reached. */
export function toggleFeature(key: string): boolean {
  if (selection.features.includes(key)) {
    update({ ...selection, features: selection.features.filter((f) => f !== key) });
    return true;
  }
  if (selection.features.length >= MAX_FEATURES) return false;
  update({ ...selection, features: [...selection.features, key] });
  return true;
}

/*
 * Hovered country (linked highlighting). Hovering a country in the heatmap or in any map outlines that country in
 * every view, so the user does not have to search for it with the eyes (lower perception / eye-movement cost).
 * Kept separate from the selection because it changes on every mouse move and only needs a cheap restyle.
 */
let hovered: string | null = null;
const hoverListeners: ((iso3: string | null) => void)[] = [];

export function getHover(): string | null {
  return hovered;
}

export function setHover(iso3: string | null): void {
  if (iso3 === hovered) return;
  hovered = iso3;
  for (const listener of hoverListeners) listener(hovered);
}

export function onHoverChange(listener: (iso3: string | null) => void): void {
  hoverListeners.push(listener);
}
