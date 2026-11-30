import * as d3 from "d3";

// Tooltip helper from the course template. Added showTooltipHtml for multi-line tooltips.
const toolTip = d3.select("#tooltip");

export function showTooltip(x: number, y: number, text: string) {
    toolTip
        .style("left", `${x+2}px`) // Adjusted to show next to the cursor
        .style("top", `${y-30}px`) // Adjusted to show above the cursor
        .style("display", "block")
        .text(text);
}

/**
 * Same as showTooltip, but takes HTML (only pass escaped text) and keeps the tooltip inside the window.
 * `gap` = distance from the cursor (the maps pass the magnifier radius so the tooltip sits next to the lens).
 */
export function showTooltipHtml(x: number, y: number, html: string, gap = 14) {
    toolTip.html(html).style("display", "block");
    const node = toolTip.node() as HTMLElement;
    const w = node.offsetWidth, h = node.offsetHeight;
    const left = x + gap + w > window.innerWidth ? x - w - gap : x + gap;
    const top = Math.max(4, Math.min(y - h / 2, window.innerHeight - h - 4));
    toolTip.style("left", `${left}px`).style("top", `${top}px`);
}

export function hideTooltip() {
    toolTip.style("display", "none");
}

/** Tooltip centred below the cursor at distance `gap` (used by the maps, so it does not cover the magnifier). */
export function showTooltipBelow(x: number, y: number, html: string, gap: number) {
    toolTip.html(html).style("display", "block");
    const node = toolTip.node() as HTMLElement;
    const w = node.offsetWidth, h = node.offsetHeight;
    const left = Math.max(4, Math.min(x - w / 2, window.innerWidth - w - 4));
    const top = y + gap + h > window.innerHeight ? y - gap - h : y + gap;
    toolTip.style("left", `${left}px`).style("top", `${Math.max(4, top)}px`);
}

/**
 * Tooltip to the left or right of the cursor at distance `gap`, vertically centred on it, kept inside the window
 * (flips side if it does not fit). The maps put it on the opposite side from the magnifier.
 */
export function showTooltipBeside(x: number, y: number, html: string, side: "left" | "right", gap: number) {
    toolTip.html(html).style("display", "block");
    const node = toolTip.node() as HTMLElement;
    const w = node.offsetWidth, h = node.offsetHeight;
    let left = side === "right" ? x + gap : x - gap - w;
    if (left < 4) left = x + gap;
    if (left + w > window.innerWidth - 4) left = x - gap - w;
    const top = Math.max(4, Math.min(y - h / 2, window.innerHeight - h - 4));
    toolTip.style("left", `${Math.max(4, left)}px`).style("top", `${top}px`);
}
