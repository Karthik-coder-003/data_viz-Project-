import * as d3 from "d3";

/*
 * k-means (Lloyd's algorithm) and PCA on already normalised points (number[][], one row per country).
 *
 * Week 5: the template version worked on the postcode example (3 fixed columns, min-max normalised inside the
 * distance function). It now works on any number of features, so it can cluster on exactly the features ticked in
 * the side panel. Same algorithm as the template:
 *   1. k random countries are the starting centroids (so "Re-run" can give a different result)
 *   2. assign every point to its nearest centroid (squared Euclidean distance)
 *   3. move every centroid to the mean of its points; repeat 2–3 until nothing changes (or maxIterations)
 * Added: an empty cluster gets the point that is farthest from its centroid, so there are always k clusters.
 * The clusters are numbered by their average normalised value (cluster 1 = highest). The cluster panel then matches
 * them to the previous result, so a group that did not change keeps its number and colour (clusterView.ts).
 */

export interface KMeansResult {
  labels: number[];      // cluster index per point
  centroids: number[][]; // one centroid per cluster
}

const sqDist = (a: number[], b: number[]) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0);

export function kMeans(points: number[][], k: number, maxIterations = 100): KMeansResult {
  const n = points.length;
  const d = points[0].length;
  k = Math.max(1, Math.min(k, n));
  let centroids = d3.shuffle(d3.range(n)).slice(0, k).map((i) => [...points[i]]);
  const labels = new Array<number>(n).fill(-1);

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    // step 2: assign
    let changed = false;
    for (let i = 0; i < n; i++) {
      let best = 0, bestD = Infinity;
      for (let j = 0; j < k; j++) {
        const dist = sqDist(points[i], centroids[j]);
        if (dist < bestD) { bestD = dist; best = j; }
      }
      if (labels[i] !== best) { labels[i] = best; changed = true; }
    }
    if (!changed && iteration > 0) break;

    // step 3: move the centroids to the mean of their points
    const sums = d3.range(k).map(() => new Array<number>(d).fill(0));
    const counts = new Array<number>(k).fill(0);
    points.forEach((p, i) => { counts[labels[i]]++; p.forEach((v, j) => (sums[labels[i]][j] += v)); });
    centroids = sums.map((s, j) => (counts[j] > 0 ? s.map((v) => v / counts[j]) : centroids[j]));

    // empty cluster: give it the point farthest from its own centroid
    for (let j = 0; j < k; j++) {
      if (counts[j] > 0) continue;
      let far = 0, farD = -1;
      points.forEach((p, i) => { const dist = sqDist(p, centroids[labels[i]]); if (dist > farD) { farD = dist; far = i; } });
      centroids[j] = [...points[far]];
      labels[far] = j;
      changed = true;
    }
  }

  // number the clusters by their average value (cluster 1 = highest average)
  const order = d3.range(k).sort((a, b) => d3.mean(centroids[b])! - d3.mean(centroids[a])!);
  const newIndex = new Array<number>(k);
  order.forEach((old, i) => (newIndex[old] = i));
  return { labels: labels.map((l) => newIndex[l]), centroids: order.map((old) => centroids[old]) };
}

/**
 * Normalises every column to its percentile rank among the given rows (0 = lowest, 1 = highest; ties share a rank).
 * Same idea as the colours of the heatmap and the quantile classes of the maps: outliers (Monaco for GDP per capita,
 * Macao for population density) would otherwise squeeze all other countries together, so the clusters would only
 * separate the outliers.
 */
export function normaliseByRank(rows: number[][]): number[][] {
  if (rows.length === 0) return [];
  const d = rows[0].length;
  const sortedCols = d3.range(d).map((j) => rows.map((r) => r[j]).sort((a, b) => a - b));
  return rows.map((r) =>
    r.map((v, j) => {
      const col = sortedCols[j];
      if (col.length <= 1) return 0.5;
      const mid = (d3.bisectLeft(col, v) + d3.bisectRight(col, v) - 1) / 2;
      return mid / (col.length - 1);
    })
  );
}

export interface PcaResult {
  coords: [number, number][]; // PC1, PC2 per point
  explained: [number, number]; // share of the variance per component (0–1)
}

/** 2D principal component analysis (power iteration on the covariance matrix). Needs at least 2 columns. */
export function pca2(rows: number[][]): PcaResult {
  const n = rows.length, d = rows[0].length;
  const means = d3.range(d).map((j) => d3.mean(rows, (r) => r[j])!);
  const X = rows.map((r) => r.map((v, j) => v - means[j]));
  const cov = d3.range(d).map((a) => d3.range(d).map((b) => d3.sum(X, (r) => r[a] * r[b]) / Math.max(1, n - 1)));
  const trace = d3.sum(d3.range(d), (j) => cov[j][j]) || 1;

  const components: number[][] = [];
  const values: number[] = [];
  let M = cov.map((r) => [...r]);
  for (let c = 0; c < 2; c++) {
    let v = d3.range(d).map((j) => 1 / (j + 1));
    for (let it = 0; it < 200; it++) {
      const w = M.map((r) => d3.sum(r, (x, j) => x * v[j]));
      const len = Math.hypot(...w) || 1;
      v = w.map((x) => x / len);
    }
    const lambda = d3.sum(M.map((r, a) => d3.sum(r, (x, b) => x * v[b]) * v[a]));
    if (d3.sum(v) < 0) v = v.map((x) => -x); // fixed orientation, so the plot does not flip between redraws
    components.push(v);
    values.push(Math.max(0, lambda));
    M = M.map((r, a) => r.map((x, b) => x - lambda * v[a] * v[b])); // remove this component
  }
  return {
    coords: X.map((r) => [d3.sum(r, (x, j) => x * components[0][j]), d3.sum(r, (x, j) => x * components[1][j])]),
    explained: [values[0] / trace, values[1] / trace],
  };
}
