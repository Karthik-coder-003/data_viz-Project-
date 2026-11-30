import * as d3 from "d3";
import { CountryData, FeatureMeta, Selection } from "./types";
import {
  getSelection, onSelectionChange, setFocus, toggleCompare, MAX_COMPARE, MAX_FEATURES, getHover, setHover, onHoverChange,
  shownFeatures,
} from "./selection";
import { hideTooltip, showTooltipBeside } from "./tooltip";
import { escapeHtml, formatValue } from "./format";
import {
  addClusterPatterns, clusterFill, clusterLine, clusterShapeSvg, getClusterResult, getHighlightedCluster, getRegion,
  getShowOnMap, onClusterChange, onHighlightChange, setShowOnMap, whyHtml,
} from "./clusterState";
import { inRegion } from "./regions";

/*
 * Task 2 – Small-multiple choropleth maps with a linked magnifier.
 *
 * "Compare the geospatial distribution for up to 5 selected features over the entire spatial region."
 *
 * One world map per feature ticked in Task 1 (1–5 maps, same order as the heatmap columns).
 *
 * Visual mapping (every map)
 *  - Mark: area (country outline), Natural Earth projection, Antarctica left out.
 *  - Value -> luminance of one blue (as in the heatmap): darker = higher. 5 quantile classes per feature, every
 *    colour = 20% of the countries with data (the legend says this in words and shows the class boundaries).
 *  - Grey hatched = no 2023 value. Plain light grey = not in the World Bank dataset.
 *
 * Link with Task 1 (shared state in selection.ts)
 *  - Ticking / unticking a feature adds / removes its map.
 *  - Selected country = red outline, compared countries = amber outline; small ones also get a ring.
 *  - Click a country = select it. Shift / Ctrl / Cmd + click = add to / remove from the comparison.
 *  - Hover a country (map or heatmap row) = black outline in every map + heatmap row highlighted.
 *
 * Magnifier (focus + context, replaces scroll-zooming)
 *  - Moving the mouse over any map shows a round magnifying lens NEXT TO the cursor (right of it; near the right
 *    edge it flips to the left), on ALL maps at the same spot. A small black ring around the cursor, joined to the
 *    lens by a dashed line, marks the area that is magnified, so the countries around the cursor stay visible.
 *    The lens hides when the cursor is off the globe.
 *    Because the lens is at the same spot on every map, the same region can be compared across the features
 *    without any extra action.
 *  - Inside the lens the countries are shown enlarged (×4 by default) with their names written in them.
 *    The scroll wheel changes the magnification (×2 … ×8). The tooltip goes on the other side of the cursor than
 *    the lens, so cursor, magnified area and lens are all visible together. The rings that mark small selected
 *    countries are drawn outside the magnified layer, so they are not blown up inside the lens.
 *  - "Zoom to selection" still zooms all maps to the selected + compared countries (drag to pan, Reset to go back).
 *
 * Week 5 (Task 3 link)
 *  - Two buttons above the maps: "Geospatial" = the Task 2 feature maps (default), "Clusters" = ONE map coloured by
 *    k-means cluster (all feature maps would show the same colours). Legend = cluster colours + number of countries;
 *    hatched = left out (no value). The region fade, outlines, hover and tooltip work the same in both views.
 *  - Region chosen in the cluster panel: countries outside it are faded on every map and all maps zoom to it.
 *  - The tooltip also says which cluster a country is in (or why it was not clustered); on the cluster map it also
 *    shows the "why this cluster?" distance bars (sketch 4).
 *
 * Performance: the outlines are thinned to what can be seen (points closer than a fraction of a pixel to the
 * previous point are dropped), which cuts the ~116 000 points per map to a fraction, and the magnifier only
 * redraws once per animation frame.
 */

const LOW_COLOR = "#e6eaf0";
const HIGH_COLOR = "#1c4a96";
const N_CLASSES = 5;
const CLASS_COLORS = d3.quantize(d3.interpolateRgb(LOW_COLOR, HIGH_COLOR), N_CLASSES);
const CLASS_NAMES = ["lowest 20%", "low 20%", "middle 20%", "high 20%", "highest 20%"];
const NOT_IN_DATASET = "#f4f4f2";
const OUTSIDE_REGION = "#d6d5d0"; // cluster map: country outside the chosen region (not clustered)
const BORDER = "#ffffff";
const FOCUS_OUTLINE = "#c0392b"; // = SELECTED_OUTLINE in heatmap.ts
const COMPARE_OUTLINE = "#f5a300";
const HOVER_OUTLINE = "#0b0b0b";
const MARKER_R = 6;     // px, ring around small selected countries
const SMALL_AREA = 60;  // px²: countries smaller than this get a ring
const LEGEND_H = 36;
const THIN_PX = 0.3;    // outline simplification tolerance in pixels (small enough to still look sharp in the lens)
const MAGNIFICATIONS = [2, 3, 4, 6, 8];
const MAX_LABELS = 14;
const CLUSTER_KEY = "__clusters"; // the single cluster map shown in the "Clusters" view
const OUTSIDE_OPACITY = 0.25;    // countries outside the chosen region
const OTHER_CLUSTER_OPACITY = 0.15; // while a cluster button is hovered: countries of the other clusters

type Props = { iso3: string; name: string; hasData: boolean };
type GeoFeature = d3.ExtendedFeature<d3.GeoGeometryObjects, Props>;
type Anchor = { iso: string; name: string; cx: number; cy: number; a: number };

interface MapView {
  key: string;
  svg: d3.Selection<SVGSVGElement, unknown, any, any>;
  layer: d3.Selection<SVGGElement, unknown, any, any>;
  countries: d3.Selection<SVGPathElement, GeoFeature, SVGGElement, unknown>;
  outlines: d3.Selection<SVGGElement, unknown, any, any>;
  markers: d3.Selection<SVGGElement, unknown, any, any>;
  hover: d3.Selection<SVGGElement, unknown, any, any>;
  lens: d3.Selection<SVGGElement, unknown, any, any>;
  legend: d3.Selection<SVGSVGElement, unknown, any, any>;
  box: d3.Selection<HTMLDivElement, unknown, any, any>;
  projection: d3.GeoProjection;
  path: d3.GeoPath;
  anchors: Anchor[];
  zoom: d3.ZoomBehavior<SVGSVGElement, unknown>;
  width: number;
  height: number;
}

let uid = 0;

export function createMap(
  container: string,
  world: d3.ExtendedFeatureCollection,
  countries: CountryData[],
  features: FeatureMeta[]
): void {
  const root = d3.select(container);
  root.selectAll("*").remove();
  root.classed("placeholder", false).classed("mapPanel", true);

  const byIso = new Map(countries.map((c) => [c.iso3, c]));
  const featureByKey = new Map(features.map((f) => [f.key, f]));
  const shapes = (world.features as GeoFeature[]).filter((f) => f.properties.iso3 !== "ATA");
  const shapesByIso = d3.group(shapes, (f) => f.properties.iso3);
  // Largest polygon of every country (rings, labels, zoom-to-selection; French Guiana should not count as "France")
  const mainByIso = new Map(
    [...shapesByIso].map(([iso, fs]) => [iso, fs.map(mainPart).reduce((a, b) => (d3.geoArea(b) > d3.geoArea(a) ? b : a))])
  );
  const nameOf = (iso: string) => byIso.get(iso)?.name ?? shapesByIso.get(iso)?.[0].properties.name ?? iso;

  // Per feature: quantile colour scale + sorted values (rank in the tooltip)
  const scales = new Map<string, d3.ScaleQuantile<string, never>>();
  const sortedDesc = new Map<string, number[]>();
  for (const f of features) {
    const vals = countries.map((c) => c.values[f.key]).filter((v): v is number => v !== null);
    scales.set(f.key, d3.scaleQuantile<string>().domain(vals).range(CLASS_COLORS));
    sortedDesc.set(f.key, [...vals].sort((a, b) => b - a));
  }
  const rankOf = (key: string, v: number) => {
    const s = sortedDesc.get(key)!;
    return { rank: 1 + d3.bisector((d: number) => -d).left(s, -v), of: s.length };
  };

  // ------------------------------------------------------------ panel: one row of keys + buttons, grid of maps
  const top = root.append("div").attr("class", "mapKeys");
  // Two buttons to switch the map area between Task 2 (feature maps) and Task 3 (cluster map)
  const viewSwitch = top.append("div").attr("class", "viewSwitch").attr("role", "group").attr("aria-label", "Map view");
  const geoButton = viewSwitch.append("button").attr("class", "viewButton").text("Geospatial")
    .attr("title", "Task 2: one map per ticked feature, colour = feature value")
    .on("click", () => setShowOnMap(false));
  const clusterButton = viewSwitch.append("button").attr("class", "viewButton").text("Clusters")
    .attr("title", "Task 3: one map coloured by k-means cluster")
    .on("click", () => setShowOnMap(true));
  const keys = top.append("div").attr("class", "mapKeyItems");
  const zoomSel = top.append("button").attr("class", "mapButton").text("Zoom to selection");
  const zoomReset = top.append("button").attr("class", "mapButton").text("Reset");
  const grid = root.append("div").attr("class", "mapGrid");
  const emptyHint = root.append("div").attr("class", "mapEmpty").style("display", "none")
    .text("Tick at least one feature in the panel on the left to show its map.");

  const defsSvg = root.append("svg").attr("width", 0).attr("height", 0).style("position", "absolute");
  const sharedDefs = defsSvg.append("defs");
  addHatch(sharedDefs, "mapHatch");
  addClusterPatterns(sharedDefs); // cluster colour + a texture per cluster (readable without colour vision)

  let views: MapView[] = [];
  let shownKeys = "";
  let transform = d3.zoomIdentity;
  let transformWidth = 1;
  let geometryK = 1; // zoom level the outlines were thinned for
  let syncing = false;
  let magnification = 4;
  let lensAt: [number, number] | null = null; // cursor position as a fraction of the map size

  // ------------------------------------------------------------ build the maps (when the feature list changes)
  function build(keysList: string[]): void {
    grid.selectAll("*").remove();
    views = [];
    const n = keysList.length;
    const cols = n <= 3 ? Math.max(1, n) : n === 4 ? 2 : 3;
    grid.style("grid-template-columns", `repeat(${cols}, minmax(0, 1fr))`)
      .style("grid-template-rows", `repeat(${Math.max(1, Math.ceil(n / cols))}, minmax(0, 1fr))`);

    for (const key of keysList) {
      const id = `mapLayer${uid++}`;
      const cell = grid.append("div").attr("class", "mapCell");
      const title = cell.append("div").attr("class", "mapTitle");
      if (key === CLUSTER_KEY) {
        title.classed("clusterTitle", true);
        title.append("b").text("Clusters");
        title.append("span").attr("class", "panelSubtitle");
      } else {
        const f = featureByKey.get(key)!;
        title.append("b").text(f.label);
        title.append("span").attr("class", "panelSubtitle").text(` (${f.unit})`);
      }
      const box = cell.append("div").attr("class", "mapBox");
      const svg = box.append("svg").attr("class", "map");
      const layer = svg.append("g").attr("id", id);
      // Styles as attributes, not CSS: CSS rules do not reach the magnified <use> copy in the lens
      layer.append("path").attr("class", "sphere").attr("fill", "#f3f6f9").attr("stroke", "#d0d5da")
        .attr("stroke-width", 0.8).attr("vector-effect", "non-scaling-stroke");
      const countryLayer = layer.append("g");
      const outlines = layer.append("g").style("pointer-events", "none");
      const hover = layer.append("g").style("pointer-events", "none");
      // Rings of small selected countries: outside `layer`, so the lens copy (<use> of layer) does not enlarge them
      const markers = svg.append("g").style("pointer-events", "none");

      // Magnifier: a clipped, enlarged copy (<use>) of this map's layer + country names
      const clipId = `${id}clip`;
      svg.append("defs").append("clipPath").attr("id", clipId).append("circle");
      const lens = svg.append("g").attr("class", "lens").style("pointer-events", "none").style("display", "none");
      lens.append("circle").attr("class", "lensBg");
      const inner = lens.append("g").attr("clip-path", `url(#${clipId})`);
      inner.append("use").attr("href", `#${id}`);
      inner.append("g").attr("class", "lensLabels");
      lens.append("circle").attr("class", "lensRim");
      lens.append("text").attr("class", "lensPower");
      lens.append("line").attr("class", "lensLink");   // dashed line from the cursor ring to the lens
      lens.append("circle").attr("class", "lensRing"); // ring around the cursor = the area shown in the lens

      const legend = cell.append("svg").attr("class", "mapLegend").attr("height", LEGEND_H);

      const countryPaths = countryLayer
        .selectAll<SVGPathElement, GeoFeature>("path")
        .data(shapes)
        .join("path")
        .attr("class", "country")
        .attr("stroke", BORDER)
        .attr("stroke-width", 0.4)
        .attr("vector-effect", "non-scaling-stroke")
        .style("cursor", (d) => (byIso.has(d.properties.iso3) ? "pointer" : "crosshair"))
        .on("mouseenter", (_, d) => setHover(d.properties.iso3))
        .on("mousemove", (event: MouseEvent, d) => tooltipBesideLens(event, view, tooltipHtml(d, key)))
        .on("mouseleave", () => { setHover(null); hideTooltip(); })
        .on("click", (event: MouseEvent, d) => {
          const iso = d.properties.iso3;
          if (!byIso.has(iso)) return;
          if (!(event.shiftKey || event.ctrlKey || event.metaKey)) setFocus(iso);
          else if (!toggleCompare(iso)) {
            tooltipBesideLens(event, view, `You can compare with at most ${MAX_COMPARE} countries.`);
          }
        });

      // Zoom is only used by the buttons and for dragging when zoomed in; the wheel controls the magnifier.
      const zoom = d3.zoom<SVGSVGElement, unknown>()
        .scaleExtent([1, 12])
        .filter((event) => event.type !== "wheel" && event.type !== "dblclick" && !event.button);
      const view: MapView = {
        key, svg, layer, countries: countryPaths, outlines, markers, hover, lens, legend, box,
        projection: d3.geoNaturalEarth1(), path: d3.geoPath(), anchors: [], zoom, width: 0, height: 0,
      };
      zoom.on("zoom", (event) => {
        applyTransform(view, event.transform);
        if (syncing) return;
        syncing = true;
        transform = event.transform;
        transformWidth = view.width;
        for (const other of views) if (other !== view) other.svg.call(other.zoom.transform, event.transform);
        syncing = false;
      });
      // After zooming, re-thin the outlines for the new zoom level (so they are not blocky when zoomed in)
      zoom.on("end", () => {
        if (syncing || Math.abs(transform.k - geometryK) < 0.01) return;
        geometryK = transform.k;
        for (const v of views) drawGeometry(v);
        update(getSelection());
      });
      svg.call(zoom);

      // Magnifier follows the mouse on every map at once
      svg.on("mousemove.lens", (event: MouseEvent) => {
        const [x, y] = d3.pointer(event, svg.node());
        moveLens([x / view.width, y / view.height]);
      });
      svg.on("mouseleave.lens", () => moveLens(null));
      (svg.node() as SVGSVGElement).addEventListener("wheel", (event) => {
        event.preventDefault();
        const i = MAGNIFICATIONS.indexOf(magnification) + (event.deltaY < 0 ? 1 : -1);
        magnification = MAGNIFICATIONS[Math.max(0, Math.min(MAGNIFICATIONS.length - 1, i))];
        drawKeys(getSelection());
        drawLens();
      }, { passive: false });

      views.push(view);
    }
    layout();
  }

  function applyTransform(v: MapView, t: d3.ZoomTransform): void {
    v.layer.attr("transform", t.toString());
    v.markers.attr("transform", t.toString());
    v.markers.selectAll<SVGCircleElement, { a: number }>("circle")
      .attr("r", MARKER_R / t.k)
      .style("display", (d) => (d.a * t.k * t.k < SMALL_AREA ? null : "none"));
    if (lensAt) drawLens();
  }

  // ------------------------------------------------------------ sizes + outlines
  function layout(): void {
    for (const v of views) {
      const node = v.box.node() as HTMLElement;
      v.width = Math.max(120, node.clientWidth);
      v.height = Math.max(60, node.clientHeight);
      v.svg.attr("width", v.width).attr("height", v.height);
      v.projection = d3.geoNaturalEarth1().fitExtent([[4, 4], [v.width - 4, v.height - 4]], { type: "Sphere" });
      v.zoom.extent([[0, 0], [v.width, v.height]]).translateExtent([[0, 0], [v.width, v.height]]);
      v.legend.attr("width", v.width);
      drawGeometry(v);
    }
    // Keep the zoomed region when the maps change size
    if (views.length > 0) {
      const r = views[0].width / transformWidth;
      const t = d3.zoomIdentity.translate(transform.x * r, transform.y * r).scale(transform.k);
      syncing = true;
      for (const v of views) v.svg.call(v.zoom.transform, t);
      syncing = false;
      transform = t;
      transformWidth = views[0].width;
    }
  }

  function drawGeometry(v: MapView): void {
    const projection = v.projection;
    const tol = THIN_PX / geometryK;
    v.path = d3.geoPath({ stream: (out: d3.GeoStream) => projection.stream(thin(out, tol)) } as d3.GeoStreamWrapper).digits(2);
    v.layer.select<SVGPathElement>("path.sphere").attr("d", d3.geoPath(projection)({ type: "Sphere" }) ?? "");
    v.countries.attr("d", (d) => v.path(d) ?? "");
    const exact = d3.geoPath(projection);
    v.anchors = [...mainByIso].map(([iso, geom]) => {
      const [cx, cy] = exact.centroid(geom);
      return { iso, name: nameOf(iso), cx, cy, a: exact.area(geom) };
    }).filter((a) => !isNaN(a.cx));
  }

  // ------------------------------------------------------------ magnifier
  const lensRadius = (v: MapView) => Math.max(36, Math.min(80, v.height * 0.36));
  let frame = 0;
  function moveLens(at: [number, number] | null): void {
    lensAt = at;
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; drawLens(); });
  }

  /**
   * Where the lens goes for a cursor at (mx, my): right of the cursor ring, or left of it when it would not fit.
   * Also returns the radius of the cursor ring (the area that is magnified).
   */
  function lensPlacement(v: MapView, mx: number, my: number) {
    const R = lensRadius(v), r0 = R / magnification, gap = 10;
    let side: "right" | "left" = "right";
    let cx = mx + r0 + gap + R;
    if (cx + R > v.width - 2) { side = "left"; cx = mx - r0 - gap - R; }
    if (cx - R < 2) cx = Math.min(v.width - R - 2, Math.max(R + 2, cx)); // very narrow map: keep it inside
    const cy = Math.max(R + 2, Math.min(v.height - R - 2, my));
    return { R, r0, cx, cy, side };
  }

  /** Is this screen point (in map px) on the globe? (invert + project back must land on the same point) */
  function onGlobe(v: MapView, mx: number, my: number): boolean {
    const [px, py] = transform.invert([mx, my]);
    const geo = v.projection.invert?.([px, py]);
    if (!geo || Math.abs(geo[1]) > 90 || Math.abs(geo[0]) > 180) return false;
    const back = v.projection(geo);
    return !!back && Math.hypot(back[0] - px, back[1] - py) < 1;
  }

  /** Tooltip on the opposite side of the cursor from the lens. */
  function tooltipBesideLens(event: MouseEvent, v: MapView, html: string): void {
    const [mx, my] = d3.pointer(event, v.svg.node());
    const p = lensPlacement(v, mx, my);
    showTooltipBeside(event.pageX, event.pageY, html, p.side === "right" ? "left" : "right", p.r0 + 8);
  }

  function drawLens(): void {
    const hovered = getHover();
    for (const v of views) {
      if (!lensAt) { v.lens.style("display", "none"); continue; }
      const mx = lensAt[0] * v.width, my = lensAt[1] * v.height, m = magnification;
      if (!onGlobe(v, mx, my)) { v.lens.style("display", "none"); continue; }
      const { R, r0, cx, cy } = lensPlacement(v, mx, my);
      v.lens.style("display", null);
      v.svg.select("clipPath circle").attr("cx", cx).attr("cy", cy).attr("r", R);
      v.lens.select("circle.lensBg").attr("cx", cx).attr("cy", cy).attr("r", R);
      v.lens.select("circle.lensRim").attr("cx", cx).attr("cy", cy).attr("r", R);
      v.lens.select("text.lensPower").attr("x", cx).attr("y", cy + R - 6).text(`×${m}`);
      // the area around the cursor (radius r0), enlarged m times, drawn centred on the lens
      v.lens.select("use").attr("transform", `translate(${cx},${cy}) scale(${m}) translate(${-mx},${-my})`);
      v.lens.select("circle.lensRing").attr("cx", mx).attr("cy", my).attr("r", r0);
      const ang = Math.atan2(cy - my, cx - mx);
      v.lens.select("line.lensLink")
        .attr("x1", mx + r0 * Math.cos(ang)).attr("y1", my + r0 * Math.sin(ang))
        .attr("x2", cx - R * Math.cos(ang)).attr("y2", cy - R * Math.sin(ang));

      // Country names inside the lens: biggest countries first, skip names that would overlap
      const k = transform.k * m;
      const candidates = v.anchors
        .map((a) => {
          const sx = transform.x + transform.k * a.cx, sy = transform.y + transform.k * a.cy;
          return { ...a, lx: cx + (sx - mx) * m, ly: cy + (sy - my) * m, screenA: a.a * k * k };
        })
        .filter((a) => a.screenA > 220 && Math.hypot(a.lx - cx, a.ly - cy) < R - 10)
        .sort((a, b) => b.screenA - a.screenA);
      const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
      const labels: typeof candidates = [];
      for (const c of candidates) {
        const w = c.name.length * 5.4 + 4, h = 12;
        const b = { x0: c.lx - w / 2, x1: c.lx + w / 2, y0: c.ly - h / 2, y1: c.ly + h / 2 };
        // whole name must fit inside the lens circle
        const dy = Math.abs(c.ly - cy) + h / 2;
        if (Math.max(Math.abs(b.x0 - cx), Math.abs(b.x1 - cx)) > Math.sqrt(Math.max(0, (R - 3) ** 2 - dy * dy))) continue;
        if (placed.some((p) => b.x0 < p.x1 && b.x1 > p.x0 && b.y0 < p.y1 && b.y1 > p.y0)) continue;
        placed.push(b);
        labels.push(c);
        if (labels.length >= MAX_LABELS) break;
      }
      v.lens.select("g.lensLabels").selectAll<SVGTextElement, (typeof labels)[number]>("text")
        .data(labels, (d) => d.iso)
        .join("text")
        .attr("x", (d) => d.lx).attr("y", (d) => d.ly)
        .classed("hovered", (d) => d.iso === hovered)
        .text((d) => d.name);
    }
  }

  // ------------------------------------------------------------ colours, outlines, legends (on every change)
  function update(s: Selection): void {
    hideTooltip();
    const showClusters = getShowOnMap();
    const wanted = showClusters ? CLUSTER_KEY : shownFeatures(s).join("|");
    if (wanted !== shownKeys) {
      shownKeys = wanted;
      build(showClusters ? [CLUSTER_KEY] : shownFeatures(s));
    }
    geoButton.classed("active", !showClusters).attr("aria-pressed", String(!showClusters));
    clusterButton.classed("active", showClusters).attr("aria-pressed", String(showClusters));
    emptyHint.style("display", showClusters || s.features.length ? "none" : "flex");
    drawKeys(s);
    const res = getClusterResult();
    const region = getRegion();
    grid.select(".clusterTitle span").text(res
      ? ` (k = ${res.k}${res.region === "World" ? "" : `, ${res.region}`}; on ${res.features.length > MAX_FEATURES
          ? `${res.features.length} features`
          : res.features.map((k) => featureByKey.get(k)!.label).join(", ")})`
      : " (tick a feature to cluster)");

    const chosen = [
      ...s.compare.map((iso) => ({ iso, focus: false })),
      ...(s.focus ? [{ iso: s.focus, focus: true }] : []),
    ];
    for (const v of views) {
      if (v.key === CLUSTER_KEY) {
        v.countries.attr("fill", (d) => {
          const iso = d.properties.iso3;
          if (!byIso.has(iso)) return NOT_IN_DATASET;
          const c = res?.assignment.get(iso);
          if (c !== undefined) return clusterFill(c);
          if (res?.excluded.has(iso)) return "url(#mapHatch)";
          return res && !inRegion(iso, res.region) ? OUTSIDE_REGION : NOT_IN_DATASET;
        });
      } else {
        const scale = scales.get(v.key)!;
        v.countries.attr("fill", (d) => {
          const c = byIso.get(d.properties.iso3);
          if (!c) return NOT_IN_DATASET;
          const val = c.values[v.key];
          return val === null ? "url(#mapHatch)" : scale(val);
        });
      }
      // Region chosen in the cluster panel: fade the rest of the world (focus + context)
      applyOpacity(v);

      const outlineData: { iso: string; focus: boolean; f: GeoFeature }[] = [];
      for (const c of chosen) for (const f of shapesByIso.get(c.iso) ?? []) outlineData.push({ ...c, f });
      // Selected = solid red, compared = dashed amber, each on a white halo: visible on every fill colour (also the
      // colourful cluster map) and the two differ by line style, not only by colour.
      const halo = v.outlines.selectAll("g.halo").data([0]).join("g").attr("class", "halo");
      const lines = v.outlines.selectAll("g.lines").data([0]).join("g").attr("class", "lines");
      halo.selectAll("path").data(outlineData).join("path")
        .attr("d", (d) => v.path(d.f) ?? "")
        .attr("fill", "none").attr("stroke", "#ffffff")
        .attr("stroke-width", (d) => (d.focus ? 5.4 : 4.6))
        .attr("vector-effect", "non-scaling-stroke").attr("stroke-linejoin", "round");
      lines.selectAll("path").data(outlineData).join("path")
        .attr("d", (d) => v.path(d.f) ?? "")
        .attr("fill", "none")
        .attr("stroke", (d) => (d.focus ? FOCUS_OUTLINE : COMPARE_OUTLINE))
        .attr("stroke-width", (d) => (d.focus ? 2.4 : 2))
        .attr("stroke-dasharray", (d) => (d.focus ? "none" : "4 2.5"))
        .attr("vector-effect", "non-scaling-stroke")
        .attr("stroke-linejoin", "round");

      const exact = d3.geoPath(v.projection);
      const markers = chosen
        .map((c) => {
          const main = mainByIso.get(c.iso);
          const a = main ? exact.area(main) : Infinity;
          return main && a < SMALL_AREA ? { ...c, a, xy: exact.centroid(main) } : null;
        })
        .filter((m): m is { iso: string; focus: boolean; a: number; xy: [number, number] } => m !== null && !isNaN(m.xy[0]));
      const ringData: ((typeof markers)[number] & { halo: boolean })[] = [];
      for (const d of markers) ringData.push({ ...d, halo: true }, { ...d, halo: false });
      v.markers.selectAll("circle").data(ringData).join("circle")
        .attr("cx", (d) => d.xy[0]).attr("cy", (d) => d.xy[1])
        .attr("fill", "none")
        .attr("stroke", (d) => (d.halo ? "#ffffff" : d.focus ? FOCUS_OUTLINE : COMPARE_OUTLINE))
        .attr("stroke-width", (d) => (d.halo ? 4.5 : 2))
        .attr("stroke-dasharray", (d) => (d.halo || d.focus ? "none" : "3 2"))
        .attr("vector-effect", "non-scaling-stroke");
      applyTransform(v, transform);
      drawLegend(v);
    }
    drawHover(getHover());
  }

  // Region fade (focus + context) and, while a cluster button is hovered, fade of the other clusters
  function applyOpacity(v: MapView): void {
    const region = getRegion();
    const res = getClusterResult();
    const hl = getHighlightedCluster();
    v.countries.attr("opacity", (d) => {
      const iso = d.properties.iso3;
      if (!inRegion(iso, region)) return OUTSIDE_OPACITY;
      if (hl !== null && res && res.assignment.get(iso) !== hl) return OTHER_CLUSTER_OPACITY;
      return 1;
    });
  }

  function drawHover(iso: string | null): void {
    for (const v of views) {
      const shapes = iso ? shapesByIso.get(iso) ?? [] : [];
      const hoverData: { f: GeoFeature; halo: boolean }[] = [];
      for (const f of shapes) hoverData.push({ f, halo: true }, { f, halo: false });
      v.hover.selectAll("path").data(hoverData).join("path")
        .attr("d", (d) => v.path(d.f) ?? "")
        .attr("fill", "none").attr("stroke", (d) => (d.halo ? "#ffffff" : HOVER_OUTLINE))
        .attr("stroke-width", (d) => (d.halo ? 4 : 1.6))
        .attr("vector-effect", "non-scaling-stroke");
      v.lens.selectAll<SVGTextElement, Anchor>("g.lensLabels text").classed("hovered", (d) => d.iso === iso);
    }
  }

  // Legend under each map: 5 equal boxes = 5 equal groups of countries, class boundaries between the boxes.
  function drawLegend(v: MapView): void {
    v.legend.selectAll("*").remove();
    if (v.key === CLUSTER_KEY) { drawClusterLegend(v); return; }
    const q = scales.get(v.key)!.quantiles();
    const vals = sortedDesc.get(v.key)!;
    const bounds = [vals[vals.length - 1], ...q, vals[0]];
    const w = Math.min(64, (v.width - 16) / N_CLASSES);
    const g = v.legend.append("g").attr("transform", "translate(8,0)");
    g.append("text").attr("class", "legendTitle").attr("y", 9)
      .text("Each colour = 20% of countries · darker = higher");
    CLASS_COLORS.forEach((color, i) => {
      g.append("rect").attr("x", i * w).attr("y", 12).attr("width", w - 1).attr("height", 9)
        .attr("fill", color).attr("stroke", "#c9c8c3")
        .append("title").text(`${CLASS_NAMES[i]} of countries: ${formatValue(bounds[i])} – ${formatValue(bounds[i + 1])}`);
    });
    const every = w < 50 ? 2 : 1;
    bounds.forEach((b, i) => {
      if (i !== 0 && i !== N_CLASSES && i % every !== 0) return;
      g.append("text").attr("class", "legendTick").attr("x", i * w).attr("y", 32)
        .attr("text-anchor", i === 0 ? "start" : i === N_CLASSES ? "end" : "middle")
        .text(formatValue(b));
    });
    const missing = countries.filter((c) => c.values[v.key] === null).length;
    if (missing > 0 && v.width > N_CLASSES * w + 110) {
      g.append("rect").attr("x", N_CLASSES * w + 14).attr("y", 12).attr("width", 9).attr("height", 9)
        .attr("fill", "url(#mapHatch)").attr("stroke", "#c9c8c3");
      g.append("text").attr("class", "legendTick").attr("x", N_CLASSES * w + 27).attr("y", 20).text(`no data (${missing})`);
    }
  }

  // Legend of the cluster map: one swatch per cluster with its number of countries
  function drawClusterLegend(v: MapView): void {
    const res = getClusterResult();
    const g = v.legend.append("g").attr("transform", "translate(8,0)");
    g.append("text").attr("class", "legendTitle").attr("y", 9)
      .text(res ? "Colour + texture = k-means cluster (same colours and numbers as the scatter and the heatmap column)" : "No clusters: tick a feature");
    if (!res) return;
    let x = 0;
    for (let c = 0; c < res.k; c++) {
      g.append("rect").attr("x", x).attr("y", 13).attr("width", 14).attr("height", 14).attr("rx", 2).attr("fill", clusterFill(c)).attr("stroke", "#555").attr("stroke-width", 0.5);
      const t = g.append("text").attr("class", "legendTick").attr("x", x + 18).attr("y", 24).text(`${c + 1} (${res.counts[c]})`);
      x += 18 + (t.node() as SVGTextElement).getComputedTextLength() + 12;
    }
    if (res.excluded.size) {
      g.append("rect").attr("x", x).attr("y", 14).attr("width", 12).attr("height", 12).attr("fill", "url(#mapHatch)").attr("stroke", "#c9c8c3");
      const t = g.append("text").attr("class", "legendTick").attr("x", x + 16).attr("y", 24).text(`left out: no value (${res.excluded.size})`);
      x += 16 + (t.node() as SVGTextElement).getComputedTextLength() + 12;
    }
    if (res.region !== "World") {
      g.append("rect").attr("x", x).attr("y", 14).attr("width", 12).attr("height", 12).attr("fill", OUTSIDE_REGION).attr("opacity", OUTSIDE_OPACITY + 0.35).attr("stroke", "#c9c8c3");
      g.append("text").attr("class", "legendTick").attr("x", x + 16).attr("y", 24).text(`outside ${res.region} (not clustered)`);
    }
  }

  function drawKeys(s: Selection): void {
    const items = [
      { swatch: `<span class="key outline" style="border-color:${FOCUS_OUTLINE}"></span>`, text: `selected: ${escapeHtml(nameOf(s.focus))}` },
      { swatch: `<span class="key outline dashed" style="border-color:${COMPARE_OUTLINE}"></span>`, text: `compared (${s.compare.length}, dashed)` },
      { swatch: `<span class="key ring"></span>`, text: "ring = small country" },
      { swatch: `<span class="key hatch"></span>`, text: "no 2023 value" },
      { swatch: `<span class="key" style="background:${NOT_IN_DATASET}"></span>`, text: "not in dataset" },
    ];
    keys.html(items.map((k) => `<span class="keyItem">${k.swatch}${k.text}</span>`).join(""));
  }

  function tooltipHtml(d: GeoFeature, hoveredKey: string): string {
    const c = byIso.get(d.properties.iso3);
    const name = `<b>${escapeHtml(c?.name ?? d.properties.name)}</b>`;
    if (!c) return `${name}<br><span class="tipMuted">not in the World Bank dataset</span>`;
    const s = getSelection();
    const role = c.iso3 === s.focus ? " <span class=\"tipMuted\">(selected)</span>"
      : s.compare.includes(c.iso3) ? " <span class=\"tipMuted\">(compared)</span>" : "";
    const lines = shownFeatures(s).map((key) => {
      const f = featureByKey.get(key)!;
      const v = c.values[key];
      if (v === null) return `${escapeHtml(f.label)}: <i>no data</i>`;
      const r = rankOf(key, v);
      const text = `${escapeHtml(f.label)}: ${formatValue(v)} <span class="tipMuted">${escapeHtml(f.unit)} · rank ${r.rank}/${r.of}</span>`;
      return key === hoveredKey ? `<b>${text}</b>` : text;
    });
    const res = getClusterResult();
    const cl = clusterLine(c.iso3);
    const clusterHtml = !cl ? "" : res?.assignment.has(c.iso3)
      ? `<br>${clusterShapeSvg(res.assignment.get(c.iso3)!)} ${hoveredKey === CLUSTER_KEY ? `<b>${cl}</b>` : cl}`
      : `<br><span class="tipMuted">${escapeHtml(cl)}</span>`;
    // "Why this cluster?" bars only on the cluster map, so the feature-map tooltips stay short
    return `${name}${role}<br>${lines.join("<br>")}${clusterHtml}${hoveredKey === CLUSTER_KEY ? whyHtml(c.iso3) : ""}`;
  }

  // ------------------------------------------------------------ zoom buttons (act on all maps via the sync)
  zoomReset.on("click", () => {
    if (views[0]) views[0].svg.transition().duration(600).call(views[0].zoom.transform, d3.zoomIdentity);
  });
  zoomSel.on("click", () => {
    const s = getSelection();
    zoomTo([s.focus, ...s.compare]);
  });

  /** Zooms all maps (via the sync) to the given countries. */
  function zoomTo(isos: string[]): void {
    const v = views[0];
    if (!v) return;
    const exact = d3.geoPath(v.projection);
    const boxes = isos.map((iso) => mainByIso.get(iso)).filter((m) => !!m).map((m) => exact.bounds(m!));
    if (boxes.length === 0) return;
    const x0 = d3.min(boxes, (b) => b[0][0])!, y0 = d3.min(boxes, (b) => b[0][1])!;
    const x1 = d3.max(boxes, (b) => b[1][0])!, y1 = d3.max(boxes, (b) => b[1][1])!;
    const k = Math.max(1, Math.min(12, 0.85 / Math.max((x1 - x0) / v.width, (y1 - y0) / v.height)));
    const t = d3.zoomIdentity.translate(v.width / 2, v.height / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    v.svg.transition().duration(750).call(v.zoom.transform, t);
  }

  onSelectionChange(update);
  // Task 3: redraw when the clusters, the Geospatial / Clusters switch or the region change; zoom to a new region
  let shownRegion = getRegion();
  onClusterChange(() => {
    update(getSelection());
    const region = getRegion();
    if (region === shownRegion) return;
    shownRegion = region;
    if (region === "World") views[0]?.svg.transition().duration(600).call(views[0].zoom.transform, d3.zoomIdentity);
    else zoomTo(countries.map((c) => c.iso3).filter((iso) => inRegion(iso, region)));
  });
  onHoverChange(drawHover);
  onHighlightChange(() => { for (const v of views) applyOpacity(v); });
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => { layout(); update(getSelection()); }, 120);
  });
}

/**
 * Stream filter that drops projected points closer than `tol` pixels to the last kept point of the same line
 * (the last point of every ring is always kept so rings stay closed). Placed after the projection, so the
 * tolerance is in screen pixels.
 */
function thin(out: d3.GeoStream, tol: number): d3.GeoStream {
  const tol2 = tol * tol;
  let inLine = false, first = true, lx = 0, ly = 0;
  let pending: [number, number] | null = null;
  return {
    point(x: number, y: number) {
      if (!inLine) { out.point(x, y); return; }
      if (first) { out.point(x, y); lx = x; ly = y; first = false; return; }
      const dx = x - lx, dy = y - ly;
      if (dx * dx + dy * dy >= tol2) { out.point(x, y); lx = x; ly = y; pending = null; }
      else pending = [x, y];
    },
    lineStart() { inLine = true; first = true; pending = null; out.lineStart(); },
    lineEnd() { if (pending) out.point(pending[0], pending[1]); pending = null; inLine = false; out.lineEnd(); },
    polygonStart() { out.polygonStart(); },
    polygonEnd() { out.polygonEnd(); },
    sphere() { out.sphere?.(); },
  };
}

function mainPart(f: GeoFeature): d3.GeoPermissibleObjects {
  if (f.geometry.type !== "MultiPolygon") return f;
  const polys = (f.geometry as GeoJSON.MultiPolygon).coordinates.map(
    (coordinates) => ({ type: "Polygon", coordinates }) as GeoJSON.Polygon
  );
  return polys.reduce((a, b) => (d3.geoArea(b) > d3.geoArea(a) ? b : a));
}

function addHatch(defs: d3.Selection<SVGDefsElement, unknown, any, any>, id: string): void {
  defs
    .append("pattern")
    .attr("id", id)
    .attr("patternUnits", "userSpaceOnUse")
    .attr("width", 6)
    .attr("height", 6)
    .attr("patternTransform", "rotate(45)")
    .call((p) => {
      p.append("rect").attr("width", 6).attr("height", 6).attr("fill", "#e9e9e6");
      p.append("line").attr("x1", 0).attr("y1", 0).attr("x2", 0).attr("y2", 6).attr("stroke", "#b9b8b3").attr("stroke-width", 1.5);
    });
}
