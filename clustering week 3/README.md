# World Development Indicators – Interactive Visualization

An interactive web page for comparing countries on World Bank development indicators (2023).
Pick one country, choose up to 9 others to compare it with and up to 5 indicators. A heatmap (Task 1) shows how they stand next to each other, and one world map per indicator (Task 2) shows how each indicator is spread over all countries, side by side, with your selection outlined.

Built with **TypeScript** and **D3.js** for the course *Data Visualization (KEN4224)*, Maastricht University.

![Screenshot: heatmap (Task 1) and one map per selected feature (Task 2)](WorldIndicatorsVis/docs/screenshot.png)

---

## Quick start

You need **[Node.js](https://nodejs.org/en/download) version 22.15 or newer**; the current LTS version works. Check with:

```bash
node -v
```

Then:

```bash
git clone <your-repository-url>
cd <repository-folder>
npm install        # first time only: downloads D3, TypeScript and webpack
npm run start      # starts the page at http://localhost:8080
```

Your browser opens the page automatically. If it doesn't, go to **http://localhost:8080** yourself.

To stop the program, click in the terminal and press **Ctrl + C**.

> **Tip:** Use Ctrl + C, not Ctrl + Z. Ctrl + Z only pauses the server: it keeps port 8080 busy, and the next `npm run start` won't work until you close that terminal.

---

## How to use it

### Task 1 – the heatmap

**Reading the heatmap:** each cell shows the raw value; its blue shows the country's world rank for that column (light = lowest, dark = highest of all countries with data). Under every column title are the unit and the real **minimum – maximum** of that indicator over all countries, so a colour can be read back to values.

| What you do | What happens |
|---|---|
| Choose a country in **Selected country** | It becomes the main country: pinned as the top row with a red outline. It replaces the old one; your comparison list stays the same |
| Type a name in **Compare with** and press Enter | That country is added as a row (max 9) |
| Click **×** on a country chip | That row is removed |
| Tick a box under **Features** | That indicator is added as a column (max 5, in the order you tick them) |
| Click a **country name** in the heatmap | That country becomes the selected country; it swaps places with the old selected country, so no row disappears |
| Click a **column title** | Rows are sorted by that column: high → low, low → high, then back to normal. The selected country stays on top |
| Hover over a **cell** | A tooltip shows the exact value, the unit and the country's rank among all countries |
| Move the mouse over the table | A **magnifier** (round lens, ×1.7, or ×2.2 when the rows have shrunk) appears next to the cursor and shows the rows around it enlarged, like the map magnifier. Useful when 10 rows make the cells small. The tooltip goes on the other side of the cursor |

### Task 2 – the maps

| What you do | What happens |
|---|---|
| Tick / untick a feature in the left panel | A world map for that feature appears / disappears (one map per ticked feature, max 5, same order as the heatmap columns) |
| Click a country on any map | It becomes the selected country (red outline, top row of the heatmap) |
| **Shift + click** (or Ctrl / Cmd + click) a country | It is added to (or removed from) the comparison, so it gets a row in the heatmap |
| Move the mouse over a map | A **magnifier** (round lens, ×4) appears **next to** the mouse (right of it, or left near the right edge) on **all maps at the same spot**. A small ring around the cursor, joined to the lens by a dashed line, marks the area shown enlarged, with country names; the countries around the cursor stay visible. The lens hides off the globe |
| Scroll while over a map | Changes the magnification (×2, ×3, ×4, ×6, ×8) |
| Hover over a country on a map | The same country is outlined in black on every map and its heatmap row is highlighted; the tooltip (on the other side of the cursor than the lens) lists its value and rank for **all** selected features |
| Hover over a heatmap row | The same country is outlined in black on every map |
| **Zoom to selection** / **Reset** | Zooms all maps together to the selected and compared countries (drag to pan) / shows the whole world again |

The whole dashboard fits on one screen (no page scrolling); how to use it is described in this README.

**Reading the maps:** one blue, darker = higher. Per feature the countries are split into **5 equal groups of 20% each** (quintiles), which the legend under every map says in words. The numbers under the legend are the group boundaries; they are uneven because most features are skewed (a few very rich or very dense countries), not because the scale is logarithmic. The selected country has a **red** outline and the compared countries an **amber** outline; countries too small to see get a ring until you zoom in. Grey hatched = no 2023 value; plain light grey = not in the World Bank dataset.

### Task 3 – clustering (panel under the side panel)

| What you do | What happens |
|---|---|
| Tick / untick features in the left panel | k-means re-clusters on exactly those features (the same max-5 boxes as the heatmap and the maps, so everything stays in sync) |
| **Region** dropdown | Only the countries of that continent (or the whole world) are clustered; the other countries fade on the maps and all maps zoom to the region; on the cluster map they are light grey, labelled *outside region (not clustered)* in the legend |
| **k** slider (2–8) / **Re-run** | Number of clusters (never more than the number of countries) / run again from new random starting countries. Groups that come out the same keep their colour and number (each new cluster takes the colour of the previous cluster it shares the most countries with) |
| Hover a dot in the scatter | Tooltip with the country's cluster and values; the same country is outlined on every map and its heatmap row highlighted (and the other way round) |
| Read the **"Why this cluster?"** bars (scatter tooltip, cluster map tooltip, heatmap cluster cell) | One bar per cluster centre: the country's distance to it. The shortest bar is its cluster (k-means picks the nearest centre). If the next centre is almost as close (within 15%), the tooltip says the country is **near the border** with that cluster, so a re-run or another k may move it |
| Click a dot / **Shift + click** a dot | It becomes the selected country / it is added to or removed from the comparison |
| Click a **cluster button** (colour · number of countries) | The most typical countries of that cluster (closest to its centre, max 10) replace the heatmap rows. If the selected country is not in that cluster, the most central member becomes the selected country. **↩ Back to my countries** undoes it; the button disappears once you change the countries by hand |
| Hover a cluster button | Dims the other clusters in the scatter |
| **Geospatial / Clusters** buttons (above the maps) | **Geospatial** = the Task 2 feature maps (default). **Clusters** = one map coloured by cluster, with a cluster legend. Outlines, hover, tooltip and region fade work in both |
| Click the **Cluster** column title in the heatmap | Sorts the rows by cluster |

**How it works:** countries without a value for one of the ticked features are left out ("n of N included", hatched on the cluster map, "–" in the heatmap). Every feature is normalised to its percentile rank (0 = lowest, 1 = highest), the same idea as the heatmap colours, so outliers such as Monaco do not dominate the distances. k-means (Lloyd's algorithm, random start as in the course template) runs on those values; clusters are numbered by their average value (cluster 1 = highest). The scatter places the clustered countries with a 2D PCA of the same values; PCA only positions the dots, and it is switched off when only 1 feature is ticked. Cluster colours are categorical and never blue (feature values), red (selected) or amber (compared).

### Colour-blind friendly

- **Feature maps and heatmap:** one blue scale from light to dark (lightness only), which works for every type of colour blindness.
- **Clusters:** colours from the Okabe–Ito and Paul Tol palettes, which are designed for colour-blind readers. We simulated protanopia, deuteranopia and tritanopia and every pair of cluster colours stays clearly different. The colours we used first failed this check: cluster 1 (green) and cluster 3 (pink) looked almost the same with red-green colour blindness.
- **Never colour alone:** every cluster also has its own **shape** in the scatter (circle, square, triangle, …), its own **texture** on the cluster map (plain, stripes, dots, …) and its **number** in the heatmap column, the legends and the tooltips.
- **Selected vs compared:** selected = solid red line, compared = **dashed** amber line, both on a white edge, so they are visible on any colour and can be told apart by line style.

### Reading the heatmap

**Reading the colours:** each column is coloured on its own, by the country's **rank** among all countries with data for that indicator. Light means among the **lowest**, dark means among the **highest**. Using the rank instead of the raw value keeps a few extreme countries (e.g. Monaco for GDP per capita) from making every other cell look the same. The number in each cell is always the real value. A grey striped cell with "–" means the World Bank has no 2023 value for that country.

---

## The data

| | |
|---|---|
| **Indicators** | World Bank, [World Development Indicators](https://databank.worldbank.org/source/world-development-indicators), 2023 values, licence CC BY 4.0 |
| **Country outlines** | [Natural Earth](https://www.naturalearthdata.com/), 1:10m Admin 0 – Countries v5.1.1, public domain |
| **Coverage** | 217 countries × 14 indicators |

The 14 indicators: GDP, GDP per capita, life expectancy, fertility rate, population aged 65+, urban population, population density, internet users, CO₂ emissions per capita, unemployment, inflation, health expenditure, women in parliament and trade.

Missing values are kept as missing; they are never replaced with 0. Number of countries without a 2023 value:

| Indicator | Missing | Indicator | Missing |
|---|---|---|---|
| GDP | 13 | CO₂ per capita | 14 |
| GDP per capita | 13 | Unemployment | 33 |
| Life expectancy | 0 | Inflation | 40 |
| Fertility rate | 0 | Health expenditure | 25 |
| Population 65+ | 0 | Women in parliament | 31 |
| Urban population | 0 | Trade | 41 |
| Population density | 2 | Internet users | 36 |

The cleaned files are already included in `dist/data/`, so you don't need to download anything to run the project.

### Re-creating the data files (optional)

`preprocessing/preprocess.py` turns the raw downloads into the files in `dist/data/`. It uses only the Python standard library (Python 3.8+).

```bash
python3 preprocessing/preprocess.py \
    <path/to/WDI_extract_Data.csv> \
    <path/to/ne_10m_admin_0_countries> \
    dist/data
```

The second argument is the shapefile path **without** the `.shp` extension. The script:

- converts the WDI extract from one row per country per indicator to one row per country
- matches every country to its outline using the World Bank code (`WB_A3`), with ISO codes as a fallback; all 217 countries match
- simplifies the outlines (Douglas–Peucker, about 2 km tolerance), shrinking the map file from 8.8 MB to 1.7 MB. The ring order already suits D3, so `@turf/rewind` isn't needed

---

## Project structure

```
├── dist/                    everything the browser loads
│   ├── index.html           page layout
│   ├── style.css            styling
│   └── data/
│       ├── countries.csv    217 countries × 14 indicators (empty cell = no data)
│       ├── features.json    label, unit and World Bank code of each indicator
│       └── world.geojson    country outlines (for the map)
├── src/                     TypeScript source code
│   ├── index.ts             start-up: loads the data and builds the page
│   ├── data.ts              loads the files in dist/data
│   ├── selection.ts         shared selection state (selected country, compared countries, features)
│   ├── controls.ts          selection panel on the left
│   ├── heatmap.ts           Task 1: the heatmap
│   ├── map.ts               Task 2: small-multiple choropleth maps (one per selected feature) + cluster map
│   ├── clusterView.ts       Task 3: clustering panel (region, k, Re-run, PCA scatter, cluster buttons)
│   ├── clusterState.ts      shared clustering result, map view (Geospatial / Clusters) and region (read by heatmap + maps)
│   ├── regions.ts           continent of every country (Region dropdown)
│   ├── tooltip.ts           tooltip helper
│   ├── format.ts            number formatting
│   ├── types.ts             TypeScript types
│   ├── barChart.ts          example chart from the course template (not used)
│   └── kmeansClustering.ts  k-means (adapted from the course template), rank normalisation and 2D PCA
├── preprocessing/
│   └── preprocess.py        builds dist/data from the raw downloads
├── docs/                    screenshots used in this README
├── package.json             dependencies and npm scripts
├── tsconfig.json            TypeScript settings
└── webpack.config.js        bundling settings
```

### How the views are linked

All views share one selection, defined in `src/selection.ts`. Each view registers once with `onSelectionChange(...)` and redraws whenever the selection changes. Changing the selection anywhere, in the panel or by clicking in a chart, updates every view. Hovering is shared the same way (`setHover` / `onHoverChange`), so a country hovered in one view is highlighted in all of them. The clustering result is shared in `src/clusterState.ts` (`onClusterChange`): the cluster panel computes it, the heatmap and the maps redraw from it.

To add a new view, write a function that calls `onSelectionChange(s => { ... })` and draws from `s.focus`, `s.compare` and `s.features`, then call it in `src/index.ts`. `heatmap.ts` and `map.ts` are complete examples.

---

## Available commands

| Command | What it does |
|---|---|
| `npm install` | Installs the dependencies (run once, and again after `package.json` changes) |
| `npm run start` | Starts a local server at http://localhost:8080 that rebuilds and reloads when you save a file |
| `npm run build` | Builds `dist/bundle.js` once. After that, `dist/` can be served by any static web server |

To host the built page (for example on GitHub Pages), run `npm run build` and publish the `dist/` folder. Opening `dist/index.html` straight from your file system won't work, because browsers block loading the data files that way. Serve it with a web server instead.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `Unsupported engine` warning or the server won't start | Your Node.js is too old. Install version 22.15 or newer from nodejs.org, open a new terminal and run `npm install` again |
| `npm: command not found` | Node.js isn't installed or the terminal was opened before installing it. Install Node.js, then open a new terminal |
| `Port 8080 is already in use` / the page doesn't open | An earlier server is still running. Close that terminal (or press Ctrl + C in it), then run `npm run start` again. Or check the terminal output: webpack may say it's running on another port such as 8081 |
| The page is empty and says *"Could not load the data"* (or the map says *"Could not load the map"*) | Check that `dist/data/` contains `countries.csv`, `features.json` and `world.geojson`, and that you opened the page through `npm run start`, not by double-clicking `index.html` |
| The browser shows *"Not secure"* | Normal for `http://localhost`. The page runs only on your own computer |
| Errors after pulling new changes | Run `npm install` again |
| Something else | Open the browser's developer tools (F12) and look at the **Console** tab for error messages |

---

## Credits

- Course code template: *Data Visualization (KEN4224)*, Maastricht University. `barChart.ts`, `tooltip.ts` and `kmeansClustering.ts` come from the template (`kmeansClustering.ts` was rewritten in week 5 to work on any set of features); `tooltip.ts` was extended with an HTML tooltip.
- `map.ts` is our own code. It uses D3's `geoNaturalEarth1` projection, `geoPath`, `scaleQuantile` and `zoom` (one zoom per map, kept in sync). The magnifier is an SVG `<use>` copy of each map, scaled around the cursor and clipped to a circle; the outlines are thinned with a small custom stream filter (`thin` in `map.ts`) so moving the lens stays smooth as described in the [d3-geo](https://d3js.org/d3-geo) and [d3-zoom](https://d3js.org/d3-zoom) documentation; the colours, hatch pattern and tooltip style are reused from `heatmap.ts` so both views look the same.
- [D3.js](https://d3js.org/) by Mike Bostock and contributors (ISC licence).
- Data: World Bank (CC BY 4.0) and Natural Earth (public domain).
