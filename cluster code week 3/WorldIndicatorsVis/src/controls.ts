import * as d3 from "d3";
import { CountryData, FeatureMeta, Selection } from "./types";
import {
  getSelection, MAX_COMPARE, MAX_FEATURES, onSelectionChange, setAllFeatures, setFocus, showFeature, toggleCompare, toggleFeature,
} from "./selection";

/*
 * Selection panel (left column): choose the focus country, the countries to compare with, and the features.
 * Built with plain d3 DOM manipulation, no UI libraries.
 */
export function createControls(container: string, countries: CountryData[], features: FeatureMeta[]): void {
  const root = d3.select(container);
  root.selectAll("*").remove();
  const byIso = new Map(countries.map((c) => [c.iso3, c]));
  const sorted = [...countries].sort((a, b) => d3.ascending(a.name, b.name));

  // ---------------------------------------------------------------- focus country
  root.append("h3").text("Selected country");
  const focusSelect = root.append("select").attr("id", "focusSelect").attr("class", "fullWidth");
  focusSelect
    .selectAll("option")
    .data(sorted)
    .join("option")
    .attr("value", (d) => d.iso3)
    .text((d) => d.name);
  focusSelect.on("change", function () {
    setFocus((this as HTMLSelectElement).value);
  });

  // ---------------------------------------------------------------- comparison countries
  root.append("h3").text(`Compare with (max ${MAX_COMPARE})`);
  const addRow = root.append("div").attr("class", "row");
  const addInput = addRow
    .append("input")
    .attr("id", "compareInput")
    .attr("list", "countryList")
    .attr("placeholder", "Type a country name…")
    .attr("class", "fullWidth");
  addRow
    .append("datalist")
    .attr("id", "countryList")
    .selectAll("option")
    .data(sorted)
    .join("option")
    .attr("value", (d) => d.name);

  const message = root.append("div").attr("class", "message");
  const chips = root.append("div").attr("class", "chips");

  const nameToIso = new Map(sorted.map((c) => [c.name.toLowerCase(), c.iso3]));
  addInput.on("change", function () {
    const input = this as HTMLInputElement;
    const iso3 = nameToIso.get(input.value.trim().toLowerCase());
    if (!iso3) {
      message.text(`"${input.value}" is not a country in the dataset.`);
      return;
    }
    if (!toggleCompare(iso3)) message.text(`You can compare with at most ${MAX_COMPARE} countries.`);
    input.value = "";
  });

  // ---------------------------------------------------------------- features
  // Heading and "All metrics" share one line, and the note is kept short, so the panel needs no scroll bar
  const featureHead = root.append("div").attr("class", "featureHead");
  featureHead.append("h3").text("Features");
  root.append("p").attr("class", "featureNote")
    .html(`Max <b>${MAX_FEATURES}</b> shown in heatmap &amp; maps; clustering uses all ticked. ` +
      `<i>Grey</i> = clustering only, click to show.`);
  const allRow = featureHead.append("label").attr("class", "allRow")
    .attr("title", "Tick every feature for the clustering (PCA); the heatmap and maps keep their 5");
  const allBox = allRow.append("input").attr("type", "checkbox")
    .on("change", function () { setAllFeatures((this as HTMLInputElement).checked, features.map((f) => f.key)); });
  allRow.append("span").text(" All metrics");
  const featureList = root.append("div").attr("class", "featureList");
  const featureRows = featureList
    .selectAll("label")
    .data(features)
    .join("label")
    .attr("class", "featureRow")
    .attr("title", (d) => `${d.fullName} (${d.unit})`);
  featureRows
    .append("input")
    .attr("type", "checkbox")
    .attr("value", (d) => d.key)
    .on("change", (event, d) => toggleFeature(d.key));
  featureRows.append("span").text((d) => ` ${d.label}`)
    .on("click", (event, d) => {
      // Click to swap: clicking the name of a grey (clustering-only) feature displays it instead of the 5th shown
      // feature. The check box itself still unticks it.
      if (getSelection().features.indexOf(d.key) >= MAX_FEATURES) {
        event.preventDefault();
        showFeature(d.key);
      }
    });
  // (unit is shown in the hover title and in the heatmap/map headers; leaving it out here lets the list use 2 columns)

  // ---------------------------------------------------------------- keep the panel in sync with the selection
  onSelectionChange((s: Selection) => {
    message.text("");
    (focusSelect.node() as HTMLSelectElement).value = s.focus;

    chips
      .selectAll<HTMLSpanElement, string>("span.chip")
      .data(s.compare, (d) => d)
      .join((enter) => {
        const chip = enter.append("span").attr("class", "chip");
        chip.append("span").attr("class", "chipLabel");
        chip
          .append("button")
          .attr("title", "Remove")
          .text("×")
          .on("click", (event, d) => toggleCompare(d));
        return chip;
      })
      .select(".chipLabel")
      .text((d) => byIso.get(d)?.name ?? d);

    featureRows.select("input").property("checked", (d) => s.features.includes(d.key));
    featureRows.each(function () { (this as HTMLElement).scrollLeft = 0; }); // a click on a long name can scroll the row
    // ticked after the first 5: used by the clustering only, not shown in the heatmap and maps
    featureRows.classed("clusterOnly", (d) => s.features.indexOf(d.key) >= MAX_FEATURES)
      .attr("title", (d) => `${d.fullName} (${d.unit})` +
        (s.features.indexOf(d.key) >= MAX_FEATURES
          ? " – used by the clustering only. Click the name to display it in the heatmap and maps instead of the 5th."
          : s.features.includes(d.key) ? " – displayed in the heatmap and maps" : ""));
    allBox.property("checked", s.features.length === features.length);
  });
}
