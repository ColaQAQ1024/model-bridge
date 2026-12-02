import type { RateSample } from "./tokenRateHistory";

/** Time span drawn by the hover chart. */
export const RATE_CHART_WINDOW_MS = 5 * 60 * 1000;
/** Rendered size of the hover chart, in CSS pixels. */
export const RATE_CHART_WIDTH = 360;
export const RATE_CHART_HEIGHT = 104;

const MAX_POINTS = 96;
const PAD_LEFT = 30;
const PAD_RIGHT = 8;
const PAD_TOP = 8;
const PAD_BOTTOM = 16;
/** Samples further apart than this start a new segment, so idle gaps are not bridged by a line. */
const GAP_BREAK_MS = 15_000;

const LINE_COLOR = "#3794ff";
const LABEL_COLOR = "#9d9d9d";
const GRID_COLOR = "#9d9d9d";

interface ChartPoint {
	readonly at: number;
	readonly value: number;
}

/**
 * Draw the recent generation speed as a line chart and encode it as a data URI, so a hover card
 * can render a real curve instead of block characters. Returns an empty string without samples.
 * @param samples Samples to draw, oldest first.
 * @param nowMs Reference time used as the right edge of the time axis.
 */
export function renderRateChartDataUri(samples: readonly RateSample[], nowMs = Date.now()): string {
	const visible = samples.filter((s) => Number.isFinite(s.tokensPerSecond) && s.at >= nowMs - RATE_CHART_WINDOW_MS);
	if (visible.length === 0) {
		return "";
	}
	const svg = buildRateChartSvg(visible, nowMs);
	return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

function buildRateChartSvg(samples: readonly RateSample[], nowMs: number): string {
	const startMs = nowMs - RATE_CHART_WINDOW_MS;
	const plotWidth = RATE_CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
	const plotHeight = RATE_CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
	const baseline = PAD_TOP + plotHeight;

	const x = (at: number): number => {
		const ratio = Math.min(Math.max((at - startMs) / RATE_CHART_WINDOW_MS, 0), 1);
		return PAD_LEFT + ratio * plotWidth;
	};

	const peak = Math.max(...samples.map((s) => s.tokensPerSecond));
	const maxRate = niceCeiling(peak * 1.1);
	const y = (value: number): number => PAD_TOP + (1 - Math.min(Math.max(value / maxRate, 0), 1)) * plotHeight;

	const parts: string[] = [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${RATE_CHART_WIDTH}" height="${RATE_CHART_HEIGHT}" viewBox="0 0 ${RATE_CHART_WIDTH} ${RATE_CHART_HEIGHT}" font-family="sans-serif">`,
		`<defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${LINE_COLOR}" stop-opacity="0.35"/><stop offset="1" stop-color="${LINE_COLOR}" stop-opacity="0"/></linearGradient></defs>`,
	];

	for (const fraction of [0, 0.5, 1]) {
		const value = maxRate * fraction;
		const lineY = y(value).toFixed(1);
		parts.push(
			`<line x1="${PAD_LEFT}" x2="${PAD_LEFT + plotWidth}" y1="${lineY}" y2="${lineY}" stroke="${GRID_COLOR}" stroke-opacity="${fraction === 0 ? 0.45 : 0.16}" stroke-width="1"/>`
		);
		parts.push(
			`<text x="${PAD_LEFT - 5}" y="${(Number(lineY) + 3).toFixed(1)}" fill="${LABEL_COLOR}" font-size="9" text-anchor="end">${formatAxisValue(value)}</text>`
		);
	}

	const minutes = Math.round(RATE_CHART_WINDOW_MS / 60_000);
	parts.push(`<text x="${PAD_LEFT}" y="${RATE_CHART_HEIGHT - 4}" fill="${LABEL_COLOR}" font-size="9">-${minutes} 分钟</text>`);
	parts.push(
		`<text x="${PAD_LEFT + plotWidth}" y="${RATE_CHART_HEIGHT - 4}" fill="${LABEL_COLOR}" font-size="9" text-anchor="end">现在</text>`
	);

	for (const segment of splitSegments(bucketize(samples, startMs))) {
		if (segment.length === 1) {
			const point = segment[0];
			parts.push(
				`<circle cx="${x(point.at).toFixed(1)}" cy="${y(point.value).toFixed(1)}" r="1.9" fill="${LINE_COLOR}"/>`
			);
			continue;
		}
		const path = segment
			.map((point, index) => `${index === 0 ? "M" : "L"}${x(point.at).toFixed(1)} ${y(point.value).toFixed(1)}`)
			.join(" ");
		const first = x(segment[0].at).toFixed(1);
		const last = x(segment[segment.length - 1].at).toFixed(1);
		parts.push(`<path d="${path} L${last} ${baseline.toFixed(1)} L${first} ${baseline.toFixed(1)} Z" fill="url(#area)"/>`);
		parts.push(
			`<path d="${path}" fill="none" stroke="${LINE_COLOR}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`
		);
	}

	const newest = samples[samples.length - 1];
	parts.push(
		`<circle cx="${x(newest.at).toFixed(1)}" cy="${y(newest.tokensPerSecond).toFixed(1)}" r="2.4" fill="${LINE_COLOR}"/>`
	);
	parts.push("</svg>");
	return parts.join("");
}

/** Average the samples into at most `MAX_POINTS` buckets so the chart stays compact. */
function bucketize(samples: readonly RateSample[], startMs: number): ChartPoint[] {
	const bucketMs = RATE_CHART_WINDOW_MS / MAX_POINTS;
	const points: ChartPoint[] = [];
	let bucket = Number.NaN;
	let sum = 0;
	let count = 0;
	let lastAt = 0;

	const flush = (): void => {
		if (count > 0) {
			points.push({ at: lastAt, value: sum / count });
		}
		sum = 0;
		count = 0;
	};

	for (const sample of samples) {
		const index = Math.floor((sample.at - startMs) / bucketMs);
		if (index !== bucket) {
			flush();
			bucket = index;
		}
		sum += sample.tokensPerSecond;
		count++;
		lastAt = sample.at;
	}
	flush();
	return points;
}

/** Split points into runs that are close enough in time to be connected by a line. */
function splitSegments(points: readonly ChartPoint[]): ChartPoint[][] {
	const segments: ChartPoint[][] = [];
	let current: ChartPoint[] = [];
	for (const point of points) {
		if (current.length > 0 && point.at - current[current.length - 1].at > GAP_BREAK_MS) {
			segments.push(current);
			current = [];
		}
		current.push(point);
	}
	if (current.length > 0) {
		segments.push(current);
	}
	return segments;
}

/** Round a value up to a friendly axis maximum (1, 2 or 5 times a power of ten). */
function niceCeiling(value: number): number {
	if (!Number.isFinite(value) || value <= 0) {
		return 10;
	}
	const magnitude = 10 ** Math.floor(Math.log10(value));
	const normalized = value / magnitude;
	const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
	return step * magnitude;
}

function formatAxisValue(value: number): string {
	return value >= 10 || value === 0 ? String(Math.round(value)) : value.toFixed(1);
}
