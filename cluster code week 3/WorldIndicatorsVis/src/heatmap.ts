import * as d3 from "d3";
import { CountryData, FeatureMeta, Selection } from "./types";
import { getHover, getSelection, onHoverChange, onSelectionChange, setFocus, setHover, shownFeatures } from "./selection";
import { hideTooltip, showTooltipBeside } from "./tooltip";
import { escapeHtml, formatValue } from "./format";
import { CLUSTER_COLORS, clusterLine, clusterTextColor, getClusterResult, onClusterChange, whyHtml } from "./clusterState";

/*
 * Task 1 – Heatmap (final sketch = detailed sketch 1: [7] Heatmap).
 *
 * Rows    = the selected country (pinned on top, red outline) + up to 9 comparison countries.
 * Columns = the ticked features (max 5), in the order they were ticked.
 * Cell text = raw value. Cell fill = percentile rank of the value among ALL countries with data for that feature,
 *             so light = lowest in the world, dark = highest in the world (per column).
 *             (Week 4 change after the Task 1 feedback: the first version used (v - min) / (max - min). With outliers
 *             such as Monaco for GDP per capita or Macao for population density, almost every cell became light.
 *             The rank-based colour spreads the countries evenly over the colour range, the same idea as the
 *             quantile classes of the Task 2 map, so both views now read the same way.)
 * Missing values are drawn as a grey hatched cell with "–".
 *
 * Operations (numbers as in the sketch):
 *  1 click a row name     -> that country becomes the selected country (pinned top row)
 *  2 hover a cell         -> tooltip with raw value, unit and rank out of all countries with data
 *  3 click a column title -> sort the comparison rows by that feature (▼ high-low, ▲ low-high, again = off);
 *                            the selected country stays pinned on top
 *  4/5 chips and checkboxes in the selection panel add/remove rows and columns (controls.ts)
 *  6 legend on the right: light = lowest, dark = highest of all 217, per column; under each column title the unit
 *    and the real minimum – maximum of that feature over all countries (so the colour can be read back to values)
 *  7 magnifier (same as on the maps): hovering the table shows a round lens next to the cursor with the rows around
 *    the cursor enlarged, so names and values stay readable when many rows make the cells small
 *
 * Week 5 (Task 3 link): a "Cluster" column in front of the features shows the k-means cluster of every row in its
 * cluster colour (number inside, "–" + hatch = not clustered). Click its title to sort the rows by cluster; a second
 * legend explains the cluster colours.
 */

// Colours (sequential, one hue light -> dark; text colour flips to white on dark cells)
const LOW_COLOR = "#e6eaf0";
const HIGH_COLOR = "#1c4a96";
const SELECTED_OUTLINE = "#c0392b";
const SELECTED_NAME_BG = "#fbeeb0";
const TEXT_DARK = "#0b0b0b";
const TEXT_LIGHT = "#ffffff";
const DARK_THRESHOLD = 0.55; // above this normalised value the cell text is white

// Size limits of one cell (px)
const MAX_CELL_W = 130, MIN_CELL_W = 72;
const MAX_CELL_H = 32, MIN_CELL_H = 18;
const CL_W = 72; // width of the cluster column (px)
const CLUSTER_SORT = "__cluster";

interface SortState { key: string; descending: boolean }

export function createHeatmap(container: string, countries: CountryData[], features: FeatureMeta[]): void {
  const root = d3.select(container);
  const featureByKey = new Map(features.map((f) => [f.key, f]));
  const byIso = new Map(countries.map((c) => [c.iso3, c]));
  const color = d3.scaleSequential(d3.interpolateRgb(LOW_COLOR, HIGH_COLOR)).domain([0, 1]);

  // Pre-compute per feature the sorted values: ascending for the colour (percentile), descending for the rank.
  const stats = new Map<string, { sortedAsc: number[]; sortedDesc: number[] }>();
  for (const f of features) {
    const vals = countries.map((c) => c.values[f.key]).filter((v): v is number => v !== null);
    const sortedAsc = [...vals].sort((a, b) => a - b);
    stats.set(f.key, { sortedAsc, sortedDesc: [...sortedAsc].reverse() });
  }
  // Percentile rank in [0, 1]: 0 = lowest country, 1 = highest country (ties get the same colour).
  const normalise = (key: string, v: number) => {
    const asc = stats.get(key)!.sortedAsc;
    return asc.length <= 1 ? 0.5 : d3.bisectLeft(asc, v) / (asc.length - 1);
  };
  const rankOf = (key: string, v: number) => {
    const s = stats.get(key)!;
    return { rank: 1 + d3.bisector((d: number) => -d).left(s.sortedDesc, -v), of: s.sortedDesc.length };
  };

  let sort: SortState | null = null;

  root.selectAll("*").remove();
  // (No panel title/subtitle: the page has to fit on one screen. The instructions are in the footer, the colour
  // meaning is in the legend.)
  const svg = root.append("svg").attr("class", "heatmap");

  function draw(s: Selection): void {
    hideTooltip();
    svg.selectAll("*").remove();

    const cols = shownFeatures(s).map((k) => featureByKey.get(k)).filter((f): f is FeatureMeta => !!f);
    const res = getClusterResult();
    if (sort && sort.key !== CLUSTER_SORT && !shownFeatures(s).includes(sort.key)) sort = null; // sorted column was removed
    if (sort && sort.key === CLUSTER_SORT && !res) sort = null;

    // Row order: selected country pinned first, then the comparison countries (sorted if requested).
    let others = s.compare.map((iso) => byIso.get(iso)).filter((c): c is CountryData => !!c);
    if (sort) {
      const { key, descending } = sort;
      others = [...others].sort((a, b) => {
        const va = key === CLUSTER_SORT ? res?.assignment.get(a.iso3) ?? null : a.values[key];
        const vb = key === CLUSTER_SORT ? res?.assignment.get(b.iso3) ?? null : b.values[key];
        if (va === null) return 1; // missing values always at the bottom
        if (vb === null) return -1;
        return descending ? vb - va : va - vb;
      });
    }
    const focus = byIso.get(s.focus);
    const rows = focus ? [focus, ...others] : others;

    const node = root.node() as HTMLElement;
    if (rows.length === 0 || cols.length === 0) {
      svg.attr("width", 0).attr("height", 0);
      root.select(".hint").remove();
      root.append("p").attr("class", "hint").text("Select at least one country and one feature in the panel on the left.");
      return;
    }
    root.select(".hint").remove();

    // ------------------------------------------------------------ layout
    const margin = { top: 52, right: res ? 170 : 90, bottom: 4, left: 130 };
    const availW = node.clientWidth - 24 - margin.left - margin.right - CL_W;
    const availH = node.clientHeight - 12 - margin.top - margin.bottom;
    const cellW = Math.max(MIN_CELL_W, Math.min(MAX_CELL_W, availW / cols.length));
    const cellH = Math.max(MIN_CELL_H, Math.min(MAX_CELL_H, availH / rows.length));
    const width = margin.left + CL_W + cols.length * cellW + margin.right;
    const height = margin.top + rows.length * cellH + margin.bottom;
    svg.attr("width", width).attr("height", Math.max(height, margin.top + 100));

    // Hatch pattern for missing values
    const defs = svg.append("defs");
    defs
      .append("pattern")
      .attr("id", "missingHatch")
      .attr("patternUnits", "userSpaceOnUse")
      .attr("width", 8)
      .attr("height", 8)
      .attr("patternTransform", "rotate(45)")
      .call((p) => {
        p.append("rect").attr("width", 8).attr("height", 8).attr("fill", "#f1f1ef");
        p.append("line").attr("x1", 0).attr("y1", 0).attr("x2", 0).attr("y2", 8).attr("stroke", "#c9c8c3").attr("stroke-width", 2);
      });

    const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);

    // ------------------------------------------------------------ column headers (operation 3: sort)
    const header = g
      .selectAll("g.colHeader")
      .data(cols)
      .join("g")
      .attr("class", "colHeader")
      .attr("transform", (_, j) => `translate(${CL_W + j * cellW + cellW / 2},0)`)
      .style("cursor", "pointer")
      .on("click", (_, f) => {
        if (!sort || sort.key !== f.key) sort = { key: f.key, descending: true };
        else if (sort.descending) sort = { key: f.key, descending: false };
        else sort = null;
        draw(getSelection());
      });
    header
      .append("title")
      .text((f) => `${f.fullName}\nClick to sort (high → low, low → high, off)`);
    header
      .append("text")
      .attr("class", "colLabel")
      .attr("y", -38)
      .attr("text-anchor", "middle")
      .text((f) => {
        const arrow = sort && sort.key === f.key ? (sort.descending ? " ▼" : " ▲") : " ⇅";
        return f.label + arrow;
      })
      .each(function (f) {
        // Long names (e.g. "CO2 emissions per capita") would run into the next column: shorten with "…"
        // (the full name is in the hover title)
        const el = this as SVGTextElement;
        const arrow = sort && sort.key === f.key ? (sort.descending ? " ▼" : " ▲") : " ⇅";
        let label = f.label;
        while (label.length > 4 && el.getComputedTextLength() > cellW - 8) {
          label = label.slice(0, -1);
          el.textContent = label.replace(/\s+$/, "") + "…" + arrow;
        }
      });
    header
      .append("text")
      .attr("class", "colUnit")
      .attr("y", -23)
      .attr("text-anchor", "middle")
      .text((f) => f.unit);
    // Real range of the feature over all countries (Week 3 feedback: show min and max)
    header
      .append("text")
      .attr("class", "colRange")
      .attr("y", -9)
      .attr("text-anchor", "middle")
      .text((f) => {
        const asc = stats.get(f.key)!.sortedAsc;
        return asc.length ? `${formatValue(asc[0])} – ${formatValue(asc[asc.length - 1])}` : "";
      });

    // Cluster column header (Task 3): click = sort by cluster (1, 2, …), again = reverse, again = off
    const clHeader = g.append("g").attr("class", "colHeader").attr("transform", `translate(${CL_W / 2},0)`)
      .style("cursor", res ? "pointer" : "default")
      .on("click", () => {
        if (!res) return;
        if (!sort || sort.key !== CLUSTER_SORT) sort = { key: CLUSTER_SORT, descending: false };
        else if (!sort.descending) sort = { key: CLUSTER_SORT, descending: true };
        else sort = null;
        draw(getSelection());
      });
    clHeader.append("title").text("k-means cluster (Task 3)\nClick to sort the rows by cluster");
    clHeader.append("text").attr("class", "colLabel").attr("y", -38).attr("text-anchor", "middle")
      .text("Cluster" + (sort && sort.key === CLUSTER_SORT ? (sort.descending ? " ▼" : " ▲") : res ? " ⇅" : ""));
    clHeader.append("text").attr("class", "colUnit").attr("y", -23).attr("text-anchor", "middle")
      .text(res ? `k = ${res.k}` : "");

    // ------------------------------------------------------------ rows
    const row = g
      .selectAll("g.row")
      .data(rows, (d: any) => d.iso3)
      .join("g")
      .attr("class", "row")
      .attr("transform", (_, i) => `translate(0,${i * cellH})`)
      .classed("hovered", (d) => d.iso3 === getHover())
      // Linked highlighting: hovering a row outlines the same country on every map
      .on("mouseenter", (_, d) => setHover(d.iso3))
      .on("mouseleave", () => setHover(null));

    // Row names (operation 1: click to select)
    const name = row
      .append("g")
      .attr("class", "rowName")
      .style("cursor", (d) => (d.iso3 === s.focus ? "default" : "pointer"))
      .on("click", (_, d) => setFocus(d.iso3));
    name
      .filter((d) => d.iso3 === s.focus)
      .append("rect")
      .attr("x", -margin.left + 6)
      .attr("y", 3)
      .attr("width", margin.left - 12)
      .attr("height", cellH - 6)
      .attr("rx", 3)
      .attr("fill", SELECTED_NAME_BG);
    name
      .append("text")
      .attr("x", -12)
      .attr("y", cellH / 2)
      .attr("dy", "0.35em")
      .attr("text-anchor", "end")
      .attr("class", (d) => (d.iso3 === s.focus ? "rowLabel selected" : "rowLabel"))
      .text((d) => d.name);
    name.append("title").text((d) => (d.iso3 === s.focus ? "Selected country" : `Click to make ${d.name} the selected country`));

    // Cells
    const cell = row
      .selectAll("g.cell")
      .data((c) => cols.map((f) => ({ c, f, v: c.values[f.key] })))
      .join("g")
      .attr("class", "cell")
      .attr("transform", (_, j) => `translate(${CL_W + j * cellW},0)`);

    cell
      .append("rect")
      .attr("x", 1)
      .attr("y", 1)
      .attr("width", cellW - 2)
      .attr("height", cellH - 2)
      .attr("rx", 3)
      .attr("fill", (d) => (d.v === null ? "url(#missingHatch)" : color(normalise(d.f.key, d.v))));

    cell
      .append("text")
      .attr("x", cellW / 2)
      .attr("y", cellH / 2)
      .attr("dy", "0.35em")
      .attr("text-anchor", "middle")
      .attr("class", "cellValue")
      .style("fill", (d) => (d.v !== null && normalise(d.f.key, d.v) > DARK_THRESHOLD ? TEXT_LIGHT : TEXT_DARK))
      .style("font-weight", (d) => (d.c.iso3 === s.focus ? 700 : 400))
      .text((d) => formatValue(d.v));

    // Operation 2: tooltip with raw value + unit + rank
    cell
      .on("mousemove", (event: MouseEvent, d) => {
        let body: string;
        if (d.v === null) {
          body = `${escapeHtml(d.f.label)}: <i>no data for 2023</i>`;
        } else {
          const { rank, of } = rankOf(d.f.key, d.v);
          const third = rank <= of / 3 ? "high" : rank > (2 * of) / 3 ? "low" : "middle";
          body =
            `${escapeHtml(d.f.label)}: <b>${formatValue(d.v)}</b> ${escapeHtml(d.f.unit)}<br>` +
            `rank ${rank} of ${of} <span class="tipMuted">(${third}; 1 = highest)</span>`;
        }
        tip(event, `<b>${escapeHtml(d.c.name)}</b><br>${body}`);
      })
      .on("mouseleave", hideTooltip);

    // Cluster cell (Task 3) – added after the feature cells, so the "g.cell" join above does not reuse it
    const clCell = row.append("g").attr("class", "cell clusterCell");
    clCell.append("rect").attr("x", 1 + (CL_W - Math.min(CL_W, cellH * 1.4)) / 2).attr("y", 1)
      .attr("width", Math.min(CL_W, cellH * 1.4) - 2).attr("height", cellH - 2).attr("rx", 3)
      .attr("fill", (d) => {
        const c = res?.assignment.get(d.iso3);
        return c === undefined ? "url(#missingHatch)" : CLUSTER_COLORS[c];
      });
    clCell.append("text").attr("x", CL_W / 2).attr("y", cellH / 2).attr("dy", "0.35em").attr("text-anchor", "middle")
      .attr("class", "cellValue")
      .style("fill", (d) => {
        const c = res?.assignment.get(d.iso3);
        return c === undefined ? TEXT_DARK : clusterTextColor(c); // dark text on the light cluster colours
      })
      .style("font-weight", 700)
      .text((d) => {
        const c = res?.assignment.get(d.iso3);
        return c === undefined ? "–" : String(c + 1);
      });
    clCell
      .on("mousemove", (event: MouseEvent, d) => {
        const line = clusterLine(d.iso3) ?? "clusters not computed yet";
        tip(event, `<b>${escapeHtml(d.name)}</b><br>${escapeHtml(line)}${whyHtml(d.iso3)}`);
      })
      .on("mouseleave", hideTooltip);

    // Selected country: red outline around the whole pinned row
    if (focus) {
      g.append("rect")
        .attr("x", -3)
        .attr("y", -1)
        .attr("width", CL_W + cols.length * cellW + 6)
        .attr("height", cellH + 2)
        .attr("rx", 5)
        .attr("fill", "none")
        .attr("stroke", SELECTED_OUTLINE)
        .attr("stroke-width", 2.5)
        .style("pointer-events", "none");
    }

    // ------------------------------------------------------------ legend (operation 6)
    const legendH = Math.min(120, Math.max(50, rows.length * cellH - 34));
    const lx = CL_W + cols.length * cellW + 28;
    const grad = defs.append("linearGradient").attr("id", "heatLegend").attr("x1", 0).attr("x2", 0).attr("y1", 1).attr("y2", 0);
    d3.range(0, 1.01, 0.1).forEach((t) => grad.append("stop").attr("offset", t).attr("stop-color", color(t)));
    const legend = g.append("g").attr("class", "legend").attr("transform", `translate(${lx},0)`);
    legend.append("text").attr("x", 0).attr("y", -9).attr("class", "legendTitle").text("world rank");
    legend.append("rect").attr("width", 14).attr("height", legendH).attr("rx", 3).attr("fill", "url(#heatLegend)").attr("stroke", "#c9c8c3");
    legend.append("text").attr("x", 20).attr("y", 10).text("highest");
    legend.append("text").attr("x", 20).attr("y", legendH).text("lowest");
    legend.append("text").attr("x", 20).attr("y", legendH / 2 + 4).attr("class", "legendNote").text("of 217");
    const miss = legend.append("g").attr("transform", `translate(0,${legendH + 16})`);
    miss.append("rect").attr("width", 14).attr("height", 14).attr("rx", 2).attr("fill", "url(#missingHatch)").attr("stroke", "#c9c8c3");
    miss.append("text").attr("x", 20).attr("y", 11).text("no data");

    // Cluster legend (Task 3), next to the rank legend
    if (res) {
      const cl = g.append("g").attr("class", "legend").attr("transform", `translate(${lx + 84},0)`);
      cl.append("text").attr("x", 0).attr("y", -9).attr("class", "legendTitle").text("cluster");
      const step = Math.min(16, Math.max(12, (legendH + 30) / res.k));
      d3.range(res.k).forEach((c) => {
        const item = cl.append("g").attr("transform", `translate(0,${c * step})`);
        item.append("rect").attr("width", 12).attr("height", Math.min(12, step - 2)).attr("rx", 2).attr("fill", CLUSTER_COLORS[c]);
        item.append("text").attr("x", 18).attr("y", 10).text(`${c + 1} (${res.counts[c]})`);
      });
      svg.attr("height", Math.max(+svg.attr("height"), margin.top + res.k * step + 4));
    }

    // ------------------------------------------------------------ magnifier (focus + context, like the maps)
    // A copy of the whole table, enlarged around the cursor, inside a round lens NEXT TO the cursor. The copy is a
    // real clone (not <use>), so the CSS text styles of the table also apply inside the lens.
    const svgW = +svg.attr("width"), svgH = +svg.attr("height");
    const area = { x0: 0, x1: margin.left + CL_W + cols.length * cellW, y0: margin.top, y1: margin.top + rows.length * cellH };
    const mag = cellH < 26 ? 2.2 : 1.7;             // stronger when the rows had to shrink
    const R = Math.max(32, Math.min(78, (svgH - 6) / 2));
    const r0 = R / mag;                              // radius of the area around the cursor shown in the lens
    defs.append("clipPath").attr("id", "heatLensClip").append("circle").attr("r", R);
    const lens = svg.append("g").attr("class", "heatLens").attr("aria-hidden", "true") // copy: not read twice by screen readers
      .style("pointer-events", "none").style("display", "none");
    lens.append("circle").attr("class", "lensBg").attr("r", R);
    const copyHolder = lens.append("g").attr("clip-path", "url(#heatLensClip)").append("g");
    copyHolder.node()!.appendChild((g.node() as SVGGElement).cloneNode(true));
    lens.append("circle").attr("class", "lensRim").attr("r", R);
    lens.append("text").attr("class", "lensPower").attr("y", R - 6).text(`×${mag}`);
    const link = svg.append("line").attr("class", "lensLink").style("pointer-events", "none").style("display", "none");
    const ring = svg.append("circle").attr("class", "lensRing").attr("r", r0).style("pointer-events", "none").style("display", "none");

    const hideLens = () => { lens.style("display", "none"); link.style("display", "none"); ring.style("display", "none"); };
    // Where the lens goes for a cursor at (mx, my): right of the cursor ring, or left when it would not fit
    placeLens = (mx: number, my: number) => {
      if (mx < area.x0 || mx > area.x1 || my < area.y0 || my > area.y1) return null;
      let cx = mx + r0 + 10 + R, side: "left" | "right" = "right";
      if (cx + R > svgW - 2) { cx = mx - r0 - 10 - R; side = "left"; }
      cx = Math.max(R + 2, Math.min(svgW - R - 2, cx));
      return { cx, cy: Math.max(R + 2, Math.min(svgH - R - 2, my)), side, gap: r0 + 8 };
    };
    svg.on("mousemove.lens", (event: MouseEvent) => {
      const [mx, my] = d3.pointer(event, svg.node());
      const place = placeLens!(mx, my);
      if (!place) { hideLens(); return; }
      const { cx, cy } = place;
      lens.style("display", null).attr("transform", `translate(${cx},${cy})`);
      svg.select("#heatLensClip circle").attr("cx", 0).attr("cy", 0);
      copyHolder.attr("transform", `scale(${mag}) translate(${-mx},${-my})`);
      ring.style("display", null).attr("cx", mx).attr("cy", my);
      const ang = Math.atan2(cy - my, cx - mx);
      link.style("display", null)
        .attr("x1", mx + r0 * Math.cos(ang)).attr("y1", my + r0 * Math.sin(ang))
        .attr("x2", cx - R * Math.cos(ang)).attr("y2", cy - R * Math.sin(ang));
    });
    svg.on("mouseleave.lens", hideLens);
  }

  // Tooltips go on the opposite side of the cursor from the lens (computed from the same cursor position)
  let placeLens: ((mx: number, my: number) => { cx: number; cy: number; side: "left" | "right"; gap: number } | null) | null = null;
  function tip(event: MouseEvent, html: string): void {
    const [mx, my] = d3.pointer(event, svg.node());
    const place = placeLens ? placeLens(mx, my) : null;
    showTooltipBeside(event.pageX, event.pageY, html, place?.side === "right" ? "left" : "right", place ? place.gap : 12);
  }

  onSelectionChange(draw);
  onClusterChange(() => draw(getSelection()));
  // Hovering a country on a map highlights its row here (if it is in the table)
  // only the real rows (the magnifier's copy has no data bound; it is redrawn with the table)
  onHoverChange((iso) => svg.selectAll<SVGGElement, CountryData>("g.row").filter((d) => !!d).classed("hovered", (d) => d.iso3 === iso));
  // Redraw when the window is resized so the cells keep fitting the panel
  window.addEventListener("resize", () => draw(getSelection()));
}
