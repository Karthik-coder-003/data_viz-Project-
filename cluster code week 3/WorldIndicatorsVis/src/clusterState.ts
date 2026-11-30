import * as d3 from "d3";
import { Region } from "./regions";

/*
 * Shared state of Task 3 (clustering), next to the selection in selection.ts.
 * The cluster panel (clusterView.ts) computes the clusters and stores them here; the heatmap (Task 1) and the maps
 * (Task 2) listen to it, so all three views always show the same clusters.
 */

/**
 * One categorical colour per cluster (k up to 8), always used in this order so cluster 1 keeps its colour when k
 * changes. Colour-blind safe: taken from the Okabe–Ito palette (bluish green, reddish purple, sky blue, blue) and
 * Paul Tol's palettes (olive, indigo, wine, sand). We simulated protanopia, deuteranopia and tritanopia (Machado et
 * al. 2009) and every pair stays clearly different (CIELAB ΔE ≥ 16). The colours we used first failed this test:
 * cluster 1 (green) and 3 (pink) looked almost the same for deuteranopes (ΔE 5.8).
 * Orange/yellow and red are left out: amber = compared country, red = selected country.
 * Colour is never the only clue: every cluster also has a SHAPE in the scatter, a PATTERN on the cluster map and its
 * NUMBER in the heatmap column and the tooltips.
 */
export const CLUSTER_COLORS = ["#009E73", "#CC79A7", "#56B4E9", "#999933", "#332288", "#882255", "#0072B2", "#DDCC77"];
export const MAX_K = CLUSTER_COLORS.length;

export interface ClusterResult {
  k: number;
  features: string[];            // feature keys the clustering used (= the ticked features)
  region: Region;
  assignment: Map<string, number>; // iso3 -> cluster index 0..k-1 (only countries that were clustered)
  excluded: Map<string, string[]>; // iso3 -> labels of the ticked features it has no value for (in region, left out)
  centroids: number[][];          // in normalised feature space
  points: Map<string, number[]>;  // iso3 -> normalised feature values
  counts: number[];               // countries per cluster
}

let result: ClusterResult | null = null;
let showOnMap = false;
let region: Region = "World";
const listeners: (() => void)[] = [];

function notify(): void {
  for (const listener of listeners) listener();
}

export function onClusterChange(listener: () => void): void {
  listeners.push(listener);
}

// Cluster whose button is hovered in the cluster panel (null = none). The maps fade every other country, also on the
// Geospatial feature maps, so a cluster can be seen against the feature distributions that explain it.
let highlighted: number | null = null;
const highlightListeners: (() => void)[] = [];
export function getHighlightedCluster(): number | null {
  return highlighted;
}
export function setHighlightedCluster(c: number | null): void {
  if (c === highlighted) return;
  highlighted = c;
  for (const listener of highlightListeners) listener();
}
export function onHighlightChange(listener: () => void): void {
  highlightListeners.push(listener);
}

export function getClusterResult(): ClusterResult | null {
  return result;
}

export function setClusterResult(r: ClusterResult | null): void {
  result = r;
  notify();
}

export function getShowOnMap(): boolean {
  return showOnMap;
}

export function setShowOnMap(show: boolean): void {
  if (show === showOnMap) return;
  showOnMap = show;
  notify();
}

export function getRegion(): Region {
  return region;
}

/** Only stores the region; the cluster panel re-clusters and then calls setClusterResult, which notifies. */
export function setRegionValue(r: Region): void {
  region = r;
}

/** Text for tooltips: which cluster a country is in, or why it is not clustered. */
export function clusterLine(iso3: string): string | null {
  if (!result) return null;
  const c = result.assignment.get(iso3);
  if (c !== undefined) return `cluster ${c + 1} of ${result.k}`;
  const missing = result.excluded.get(iso3);
  if (missing) return `not clustered: no value for ${missing.join(", ")}`;
  return result.region === "World" ? null : `not clustered: outside ${result.region}`;
}

/**
 * Sketch 4 "Why is it here?" (L7: explain cluster membership with the metric).
 * Distance from the country to every cluster centre, in the same normalised space k-means used (each feature as a
 * percentile rank 0–1). k-means puts a country in the cluster with the nearest centre, so the shortest bar IS the
 * reason. If the second-nearest centre is almost as close, the country sits near the border between two clusters:
 * a re-run or another k may move it, which a flat cluster colour does not show.
 */
export const BORDER_RATIO = 1.15; // second-nearest centre at most 15% farther = "near the border"

export function clusterDistances(iso3: string): { cluster: number; distance: number }[] | null {
  const p = result?.points.get(iso3);
  if (!result || !p) return null;
  return result.centroids
    .map((c, cluster) => ({ cluster, distance: Math.sqrt(c.reduce((s, v, j) => s + (v - p[j]) ** 2, 0)) }))
    .sort((a, b) => a.distance - b.distance);
}

/** HTML block for the tooltips: one bar per centre (nearest first) + a note when the country is near a border. */
export function whyHtml(iso3: string): string {
  const d = clusterDistances(iso3);
  if (!d || d.length < 2) return "";
  const max = d[d.length - 1].distance || 1;
  const rows = d.map(({ cluster, distance }, i) =>
    `<div class="whyRow${i === 0 ? " whyOwn" : ""}">` +
    clusterShapeSvg(cluster, 11) +
    `<span class="whyNum">${cluster + 1}</span>` +
    `<span class="whyBar" style="width:${Math.max(2, (distance / max) * 90).toFixed(0)}px;background:${CLUSTER_COLORS[cluster]}"></span>` +
    `<span class="whyVal">${distance.toFixed(2)}${i === 0 ? " ← nearest = its cluster" : ""}</span></div>`
  ).join("");
  const near = d[1].distance <= d[0].distance * BORDER_RATIO;
  const note = near
    ? `<div class="whyNote">Near the border with cluster ${d[1].cluster + 1}: a re-run or another k may move it.</div>`
    : `<div class="whyNote">Clearly closest to cluster ${d[0].cluster + 1}.</div>`;
  return `<div class="why"><div class="whyTitle">Why this cluster? Distance to each cluster centre</div>${rows}${note}</div>`;
}

// ------------------------------------------------------------ second encodings (not colour alone)

/** Shape of each cluster's dots in the scatter: circle, square, triangle, diamond, cross, star, Y, triangle down. */
const SHAPES: { type: d3.SymbolType; rotate: number }[] = [
  { type: d3.symbolCircle, rotate: 0 }, { type: d3.symbolSquare, rotate: 0 }, { type: d3.symbolTriangle, rotate: 0 },
  { type: d3.symbolDiamond, rotate: 0 }, { type: d3.symbolCross, rotate: 0 }, { type: d3.symbolStar, rotate: 0 },
  { type: d3.symbolWye, rotate: 0 }, { type: d3.symbolTriangle, rotate: 180 },
];

export function clusterSymbol(c: number, area: number): string {
  return d3.symbol(SHAPES[c % SHAPES.length].type, area)() ?? "";
}
export function clusterSymbolRotate(c: number): number {
  return SHAPES[c % SHAPES.length].rotate;
}

/** Small inline SVG of the cluster's shape in its colour (legend buttons, tooltips). */
export function clusterShapeSvg(c: number, size = 12): string {
  const r = clusterSymbolRotate(c);
  return `<svg class="clShape" width="${size}" height="${size}" viewBox="-7 -7 14 14" aria-hidden="true">` +
    `<path d="${clusterSymbol(c, 70)}" transform="rotate(${r})" fill="${CLUSTER_COLORS[c]}" stroke="#333" stroke-width="0.8"></path></svg>`;
}

/** Text colour that is readable on the cluster colour (dark on the light ones, white on the dark ones). */
export function clusterTextColor(c: number): string {
  const hsl = d3.hsl(CLUSTER_COLORS[c]);
  const rgb = d3.rgb(CLUSTER_COLORS[c]);
  const lum = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
  return lum > 0.5 || hsl.l > 0.7 ? "#0b0b0b" : "#ffffff";
}

/**
 * Patterns for the cluster map: the cluster colour with a different white texture per cluster (none, diagonal lines,
 * dots, horizontal lines, cross-hatch, vertical lines, other diagonal, grid). Use with fill="url(#clusterPattern0)".
 */
export function addClusterPatterns(defs: d3.Selection<SVGDefsElement, unknown, any, any>): void {
  const S = 6, ink = "rgba(255,255,255,0.75)";
  CLUSTER_COLORS.forEach((color, c) => {
    const p = defs.append("pattern").attr("id", `clusterPattern${c}`).attr("patternUnits", "userSpaceOnUse")
      .attr("width", S).attr("height", S);
    p.append("rect").attr("width", S).attr("height", S).attr("fill", color);
    const line = (x1: number, y1: number, x2: number, y2: number) =>
      p.append("line").attr("x1", x1).attr("y1", y1).attr("x2", x2).attr("y2", y2).attr("stroke", ink).attr("stroke-width", 1.1);
    switch (c % 8) {
      case 1: line(0, S, S, 0); line(-1, 1, 1, -1); line(S - 1, S + 1, S + 1, S - 1); break;
      case 2: p.append("circle").attr("cx", S / 2).attr("cy", S / 2).attr("r", 1.2).attr("fill", ink); break;
      case 3: line(0, S / 2, S, S / 2); break;
      case 4: line(0, S, S, 0); line(0, 0, S, S); break;
      case 5: line(S / 2, 0, S / 2, S); break;
      case 6: line(0, 0, S, S); line(-1, S - 1, 1, S + 1); line(S - 1, -1, S + 1, 1); break;
      case 7: line(0, S / 2, S, S / 2); line(S / 2, 0, S / 2, S); break;
    }
  });
}
export const clusterFill = (c: number) => `url(#clusterPattern${c})`;
