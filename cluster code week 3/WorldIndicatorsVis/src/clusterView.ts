import * as d3 from "d3";
import { CountryData, FeatureMeta, Selection } from "./types";
import {
  getHover, getSelection, onHoverChange, onSelectionChange, setCountries, setFocus, setHover, toggleCompare, MAX_COMPARE,
} from "./selection";
import {
  CLUSTER_COLORS, ClusterResult, MAX_K, clusterShapeSvg, clusterSymbol, clusterSymbolRotate, getClusterResult, getRegion,
  setClusterResult, setRegionValue, whyHtml, setHighlightedCluster,
} from "./clusterState";
import { kMeans, normaliseByRank, pca2, PcaResult } from "./kmeansClustering";
import { REGIONS, Region, inRegion } from "./regions";
import { hideTooltip, showTooltipHtml } from "./tooltip";
import { escapeHtml, formatValue } from "./format";

/*
 * Task 3 – Clustering panel (final sketch). "Explore the similarities between spatial areas."
 *
 * Interaction with k-means (parameter refinement)
 *  - The clustering uses all features ticked in the side panel (no limit; the heatmap and maps show the first 5): one set of check boxes for the
 *    heatmap, the maps and the clustering, so they are always in sync.
 *  - Region: World or one continent; only those countries are clustered (and the maps zoom to it).
 *  - k slider (2–8, never more than the number of countries) and Re-run (k-means starts from random countries).
 *    Colours stay stable: new clusters take the colour of the previous cluster they share most countries with.
 *  - Countries without a value for one of the ticked features are left out ("n of N included").
 *
 * Output
 *  - PCA scatter of the clustered countries, colour = cluster. PCA is only used to place the dots (the clusters are
 *    computed on the features themselves); with only 1 ticked feature PCA is switched off.
 *  - Cluster buttons with the number of countries; clicking one puts that cluster in the heatmap (the most typical
 *    countries, i.e. closest to the cluster centre, max 10 rows) and replaces the previous rows. If the selected
 *    country is not in that cluster, the most central member becomes the selected country. "Back to my countries"
 *    undoes it; the button disappears as soon as the countries are changed by hand.
 *
 * Links (shared state in selection.ts / clusterState.ts)
 *  - Hover a dot = the same country outlined on every map and its heatmap row highlighted (and the other way round).
 *    The tooltip explains WHY the country is in its cluster (sketch 4): its distance to every cluster centre.
 *  - Click a dot = make it the selected country (pinned top row of the heatmap, red outline on the map).
 *    Shift + click = add it to / remove it from the comparison.
 *  - The heatmap gets a cluster column, the map area a "Geospatial / Clusters" switch (heatmap.ts, map.ts).
 */

const FOCUS_OUTLINE = "#c0392b";
const COMPARE_OUTLINE = "#f5a300";
const HOVER_OUTLINE = "#0b0b0b";
const DOT_AREA = 46;      // px² of a dot (each cluster has its own shape, see clusterState.ts)
const PICK_RADIUS = 14; // px: hovering within this distance of a dot picks it

export function createClusterView(container: string, countries: CountryData[], features: FeatureMeta[]): void {
  const root = d3.select(container);
  root.selectAll("*").remove();
  root.classed("placeholder", false).classed("clusterPanel", true);

  const byIso = new Map(countries.map((c) => [c.iso3, c]));
  const featureByKey = new Map(features.map((f) => [f.key, f]));
  const sortedDesc = new Map<string, number[]>();
  for (const f of features) {
    sortedDesc.set(f.key, countries.map((c) => c.values[f.key]).filter((v): v is number => v !== null).sort((a, b) => b - a));
  }
  const rankOf = (key: string, v: number) => {
    const s = sortedDesc.get(key)!;
    return { rank: 1 + d3.bisector((d: number) => -d).left(s, -v), of: s.length };
  };

  let kWanted = 4; // k chosen with the slider (remembered)
  let k = 4;        // k actually used (never more than the number of countries)
  let lastKey = ""; // features + region + k the current clustering was made for
  let pca: PcaResult | null = null;
  let plotted: { iso: string; x: number; y: number; c: number }[] = [];
  let undo: { focus: string; compare: string[] } | null = null;
  let undoTarget = ""; // the selection the cluster button produced; any other selection hides "Back to my countries"
  const selKey = (focus: string, compare: string[]) => focus + "|" + compare.join(",");

  // ------------------------------------------------------------ panel layout
  root.attr("aria-label", "Clustering (k-means) of the countries on the ticked features");

  const regionRow = root.append("label").attr("class", "clRow");
  regionRow.append("span").attr("class", "clLabel").text("Region");
  const regionSelect = regionRow.append("select").attr("class", "clSelect");
  const regionCounts = new Map<string, number>(REGIONS.map((r) => [r, countries.filter((c) => inRegion(c.iso3, r)).length]));
  regionSelect
    .selectAll("option")
    .data<Region>(["World", ...REGIONS])
    .join("option")
    .attr("value", (d) => d)
    .text((d) => (d === "World" ? `World (all ${countries.length})` : `${d} (${regionCounts.get(d)})`));

  const kRow = root.append("div").attr("class", "clRow");
  kRow.append("label").attr("class", "clLabel").attr("for", "kSlider").text("k");
  const kSlider = kRow.append("input").attr("id", "kSlider").attr("type", "range").attr("min", 2).attr("max", MAX_K)
    .attr("step", 1).property("value", k).attr("class", "clSlider");
  const kValue = kRow.append("span").attr("class", "clKValue");
  const rerun = kRow.append("button").attr("class", "mapButton").text("Re-run")
    .attr("title", "k-means starts from random countries, so a re-run can give a different clustering");

  const included = root.append("div").attr("class", "clIncluded");
  const legend = root.append("div").attr("class", "clLegend");
  const undoRow = root.append("div").attr("class", "clUndo").style("display", "none");
  const undoButton = undoRow.append("button").attr("class", "mapButton").text("↩ Back to my countries")
    .attr("title", "Restore the selected and compared countries from before the cluster was put in the heatmap");

  const plotBox = root.append("div").attr("class", "clPlot");
  const svg = plotBox.append("svg");
  const message = plotBox.append("div").attr("class", "clMessage").style("display", "none");

  // ------------------------------------------------------------ clustering
  function compute(s: Selection, force: boolean): void {
    const region = getRegion();
    const regionCountries = countries.filter((c) => inRegion(c.iso3, region));
    const keys = s.features;

    const complete = regionCountries.filter((c) => keys.length > 0 && keys.every((key) => c.values[key] !== null));
    const excluded = new Map<string, string[]>();
    if (keys.length > 0) {
      for (const c of regionCountries) {
        const missing = keys.filter((key) => c.values[key] === null).map((key) => featureByKey.get(key)!.label);
        if (missing.length) excluded.set(c.iso3, missing);
      }
    }
    const n = complete.length;
    const kMax = Math.max(2, Math.min(MAX_K, n));
    kSlider.attr("max", kMax);
    k = Math.min(kWanted, kMax);
    kSlider.property("value", k);
    kValue.text(String(k));
    included.html(keys.length === 0 ? "" :
      `<b>${n} of ${regionCountries.length}</b> countries included` +
      (excluded.size ? ` · ${excluded.size} left out (no value for a ticked feature)` : ""));

    // Order-independent: swapping which 5 features the heatmap shows does not change the set, so no re-clustering
    const key = `${[...keys].sort().join("|")}#${region}#${k}`;
    if (!force && key === lastKey) { drawMarks(s); return; }
    lastKey = key;

    if (keys.length === 0 || n < 2) {
      pca = null;
      plotted = [];
      setClusterResult(null);
      showMessage(keys.length === 0 ? "Tick at least one feature in the side panel to cluster the countries."
        : `Only ${n} countr${n === 1 ? "y has" : "ies have"} a value for all ticked features in ${region}: too few to cluster.`);
      drawLegend(null);
      return;
    }

    const points = normaliseByRank(complete.map((c) => keys.map((key) => c.values[key] as number)));
    const km = keepColours(kMeans(points, k), complete.map((c) => c.iso3), getClusterResult());
    const assignment = new Map(complete.map((c, i) => [c.iso3, km.labels[i]]));
    const result: ClusterResult = {
      k: km.centroids.length,
      features: [...keys],
      region,
      assignment,
      excluded,
      centroids: km.centroids,
      points: new Map(complete.map((c, i) => [c.iso3, points[i]])),
      counts: d3.range(km.centroids.length).map((j) => km.labels.filter((l) => l === j).length),
    };
    pca = keys.length >= 2 ? pca2(points) : null;
    plotted = complete.map((c, i) => ({ iso: c.iso3, x: pca ? pca.coords[i][0] : 0, y: pca ? pca.coords[i][1] : 0, c: km.labels[i] }));
    drawLegend(result);
    drawPlot(s);
    setClusterResult(result); // heatmap + maps redraw
  }

  /**
   * Keeps colours and numbers stable: a re-run starts k-means from new random countries, so the same groups can come
   * out in a different order (and would swap colours). Each new cluster gets the number of the previous cluster it
   * shares the most countries with (greedy matching on the overlap), so a group that did not change keeps its colour.
   * Clusters that match nothing get the free numbers. Numbers always stay 1..k.
   */
  function keepColours(km: { labels: number[]; centroids: number[][] }, isos: string[], prev: ClusterResult | null) {
    const kk = km.centroids.length;
    if (!prev) return km;
    const overlap = d3.range(kk).map(() => new Array<number>(kk).fill(0)); // [new][old]
    isos.forEach((iso, i) => {
      const old = prev.assignment.get(iso);
      if (old !== undefined && old < kk) overlap[km.labels[i]][old]++;
    });
    const map = new Array<number>(kk).fill(-1), taken = new Set<number>();
    const pairs: [number, number, number][] = [];
    for (let a = 0; a < kk; a++) for (let b = 0; b < kk; b++) if (overlap[a][b] > 0) pairs.push([overlap[a][b], a, b]);
    pairs.sort((p, q) => q[0] - p[0]);
    for (const [, a, b] of pairs) if (map[a] < 0 && !taken.has(b)) { map[a] = b; taken.add(b); }
    let free = 0;
    for (let a = 0; a < kk; a++) if (map[a] < 0) { while (taken.has(free)) free++; map[a] = free; taken.add(free); }
    const centroids = new Array<number[]>(kk);
    map.forEach((to, from) => (centroids[to] = km.centroids[from]));
    return { labels: km.labels.map((l) => map[l]), centroids };
  }

  // ------------------------------------------------------------ cluster buttons (legend)
  function drawLegend(result: ClusterResult | null): void {
    const items = result ? d3.range(result.k) : [];
    legend.selectAll<HTMLButtonElement, number>("button")
      .data(items)
      .join("button")
      .attr("class", "clChip")
      .attr("title", (c) => `Cluster ${c + 1}: ${result!.counts[c]} countries.\nClick to put its most typical countries in the heatmap (replaces the current rows).`)
      .html((c) => `${clusterShapeSvg(c)}${c + 1}<span class="tipMuted"> · ${result!.counts[c]}</span>`)
      .on("mouseenter", (_, c) => highlightCluster(c))
      .on("mouseleave", () => highlightCluster(null))
      .on("click", (_, c) => putClusterInHeatmap(c));
  }

  function putClusterInHeatmap(c: number): void {
    const result = getClusterResult();
    if (!result) return;
    const centre = result.centroids[c];
    const members = [...result.assignment].filter(([, cl]) => cl === c).map(([iso]) => iso)
      .sort((a, b) => d3.sum(result.points.get(a)!, (v, j) => (v - centre[j]) ** 2) - d3.sum(result.points.get(b)!, (v, j) => (v - centre[j]) ** 2));
    const s = getSelection();
    if (!undo) undo = { focus: s.focus, compare: [...s.compare] };
    // Keep the selected country if it is in the cluster; otherwise the most central member becomes the selected one
    const focus = members.includes(s.focus) ? s.focus : members[0];
    const compare = members.filter((iso) => iso !== focus).slice(0, MAX_COMPARE);
    undoTarget = selKey(focus, compare);
    setCountries(focus, compare);
    undoRow.style("display", null);
  }

  undoButton.on("click", () => {
    const back = undo;
    undo = null;
    undoRow.style("display", "none");
    if (back) setCountries(back.focus, back.compare);
  });

  // ------------------------------------------------------------ scatter
  let x = d3.scaleLinear(), y = d3.scaleLinear();
  let delaunay: d3.Delaunay<{ iso: string; x: number; y: number; c: number }> | null = null;
  let clusterHighlight: number | null = null;

  function showMessage(text: string): void {
    svg.selectAll("*").remove();
    message.style("display", "flex").text(text);
  }

  function drawPlot(s: Selection): void {
    if (!pca) {
      showMessage("PCA needs at least 2 ticked features, so the scatter is switched off. The clusters are still shown in the heatmap and on the map.");
      delaunay = null;
      return;
    }
    message.style("display", "none");
    svg.selectAll("*").remove();
    const node = plotBox.node() as HTMLElement;
    const w = Math.max(160, node.clientWidth), h = Math.max(120, node.clientHeight);
    svg.attr("width", w).attr("height", h);
    const pad = { l: 10, r: 10, t: 18, b: 18 };
    const [x0, x1] = d3.extent(plotted, (d) => d.x) as [number, number];
    const [y0, y1] = d3.extent(plotted, (d) => d.y) as [number, number];
    const dx = (x1 - x0) * 0.06 || 1, dy = (y1 - y0) * 0.06 || 1;
    x = d3.scaleLinear().domain([x0 - dx, x1 + dx]).range([pad.l, w - pad.r]);
    y = d3.scaleLinear().domain([y0 - dy, y1 + dy]).range([h - pad.b, pad.t]);

    // axes through the centre of the data (PCA coordinates are centred on 0)
    const axes = svg.append("g").attr("class", "clAxes");
    axes.append("line").attr("x1", pad.l).attr("x2", w - pad.r).attr("y1", y(0)).attr("y2", y(0));
    axes.append("line").attr("x1", x(0)).attr("x2", x(0)).attr("y1", pad.t).attr("y2", h - pad.b);
    // axis names in the corners, so they never cover dots
    axes.append("text").attr("x", w - 4).attr("y", h - 5).attr("text-anchor", "end")
      .text(`PC1 → (${Math.round(pca.explained[0] * 100)}% of variance)`);
    axes.append("text").attr("x", 4).attr("y", 12)
      .text(`↑ PC2 (${Math.round(pca.explained[1] * 100)}%)`);

    // one shape per cluster + its colour, so the clusters can be told apart without seeing colour
    svg.append("g").attr("class", "clDots").selectAll("path")
      .data(plotted, (d: any) => d.iso)
      .join("path")
      .attr("d", (d) => clusterSymbol(d.c, DOT_AREA))
      .attr("transform", (d) => `translate(${x(d.x)},${y(d.y)}) rotate(${clusterSymbolRotate(d.c)})`)
      .attr("fill", (d) => CLUSTER_COLORS[d.c]);
    svg.append("g").attr("class", "clMarks").style("pointer-events", "none");

    delaunay = d3.Delaunay.from(plotted, (d) => x(d.x), (d) => y(d.y));
    svg.append("rect").attr("width", w).attr("height", h).attr("fill", "transparent")
      .on("mousemove", (event: MouseEvent) => {
        const d = pick(event);
        setHover(d ? d.iso : null);
        if (d) showTooltipHtml(event.pageX, event.pageY, tooltipHtml(d.iso));
        else hideTooltip();
      })
      .on("mouseleave", () => { setHover(null); hideTooltip(); })
      .on("click", (event: MouseEvent) => {
        const d = pick(event);
        if (!d) return;
        if (!(event.shiftKey || event.ctrlKey || event.metaKey)) setFocus(d.iso);
        else if (!toggleCompare(d.iso)) showTooltipHtml(event.pageX, event.pageY, `You can compare with at most ${MAX_COMPARE} countries.`);
      })
      .style("cursor", "pointer");
    drawMarks(s);
  }

  function pick(event: MouseEvent) {
    if (!delaunay) return null;
    const [mx, my] = d3.pointer(event, svg.node());
    const i = delaunay.find(mx, my);
    const d = plotted[i];
    return d && Math.hypot(x(d.x) - mx, y(d.y) - my) <= PICK_RADIUS ? d : null;
  }

  /** Rings for the selected (red), compared (amber) and hovered (black) country; dims other clusters on chip hover. */
  function drawMarks(s: Selection): void {
    if (!pca) return;
    const hovered = getHover();
    const at = new Map(plotted.map((d) => [d.iso, d]));
    // selected = solid red, compared = dashed amber (line style, not only colour), both on a white halo
    const rings = [
      ...s.compare.filter((iso) => at.has(iso)).map((iso) => ({ iso, color: COMPARE_OUTLINE, r: 7, w: 2, dash: "3 2" })),
      ...(at.has(s.focus) ? [{ iso: s.focus, color: FOCUS_OUTLINE, r: 8, w: 2.4, dash: "none" }] : []),
      ...(hovered && at.has(hovered) ? [{ iso: hovered, color: HOVER_OUTLINE, r: 10, w: 1.6, dash: "none" }] : []),
    ];
    const ring = svg.select("g.clMarks").selectAll<SVGGElement, (typeof rings)[number]>("g").data(rings).join((enter) => {
      const g = enter.append("g");
      g.append("circle").attr("class", "halo").attr("fill", "none").attr("stroke", "#fff");
      g.append("circle").attr("class", "line").attr("fill", "none");
      return g;
    });
    ring.attr("transform", (d) => `translate(${x(at.get(d.iso)!.x)},${y(at.get(d.iso)!.y)})`);
    ring.select("circle.halo").attr("r", (d) => d.r).attr("stroke-width", (d) => d.w + 3);
    ring.select("circle.line").attr("r", (d) => d.r).attr("stroke", (d) => d.color).attr("stroke-width", (d) => d.w)
      .attr("stroke-dasharray", (d) => d.dash);
    svg.select("g.clDots").selectAll<SVGPathElement, (typeof plotted)[number]>("path")
      .attr("opacity", (d) => (clusterHighlight === null || d.c === clusterHighlight ? 1 : 0.15))
      .attr("d", (d) => clusterSymbol(d.c, d.iso === hovered ? DOT_AREA * 2.2 : DOT_AREA));
  }

  function highlightCluster(c: number | null): void {
    clusterHighlight = c;
    drawMarks(getSelection());
    setHighlightedCluster(c); // also fades the other countries on every map (Geospatial and Clusters view)
  }

  function tooltipHtml(iso: string): string {
    const c = byIso.get(iso)!;
    const result = getClusterResult()!;
    const s = getSelection();
    const role = iso === s.focus ? ' <span class="tipMuted">(selected)</span>' : s.compare.includes(iso) ? ' <span class="tipMuted">(compared)</span>' : "";
    const cl = result.assignment.get(iso)!;
    const lines = result.features.map((key) => {
      const f = featureByKey.get(key)!;
      const v = c.values[key] as number;
      const r = rankOf(key, v);
      return `${escapeHtml(f.label)}: ${formatValue(v)} <span class="tipMuted">${escapeHtml(f.unit)} · rank ${r.rank}/${r.of}</span>`;
    });
    return `<b>${escapeHtml(c.name)}</b>${role}<br>` +
      `${clusterShapeSvg(cl)} cluster ${cl + 1} of ${result.k}` +
      ` <span class="tipMuted">(${result.counts[cl]} countries)</span><br>${lines.join("<br>")}` +
      whyHtml(iso) +
      `<span class="tipMuted">click = select · Shift + click = compare</span>`;
  }

  // ------------------------------------------------------------ events
  kSlider.on("input", function () {
    kWanted = k = +(this as HTMLInputElement).value;
    kValue.text(String(k));
    compute(getSelection(), false);
  });
  rerun.on("click", () => compute(getSelection(), true));
  regionSelect.on("change", function () {
    setRegionValue((this as HTMLSelectElement).value as Region);
    compute(getSelection(), true);
  });

  onSelectionChange((s) => {
    // The user changed the countries by hand after using a cluster button: undo would throw that edit away, so hide it
    if (undo && selKey(s.focus, s.compare) !== undoTarget) {
      undo = null;
      undoRow.style("display", "none");
    }
    compute(s, false); // re-clusters only when the features changed, else just redraws rings
  });
  onHoverChange(() => drawMarks(getSelection()));
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => drawPlot(getSelection()), 150);
  });
}
