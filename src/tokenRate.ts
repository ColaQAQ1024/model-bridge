import * as vscode from "vscode";
import { textTokenLength } from "./provideToken";
import { tokenRateHistory } from "./tokenRateHistory";

/** How often the live rate is recounted and pushed to the status bar and history. */
const REFRESH_INTERVAL_MS = 500;
/** Recount tokens at most this often; tokenizing on every chunk is too costly. */
const RECOUNT_INTERVAL_MS = 400;

/**
 * Tracks generation speed for one streaming response. The rate is shown in the status bar
 * and recorded to the shared history for the rate panel. Token counts are estimated with the
 * bundled tokenizer while streaming, then recounted in full when the response finishes.
 * Speed is measured from the first output chunk, so time-to-first-token does not dilute it.
 */
export class TokenRateTracker {
	private _text = "";
	private _tokens = 0;
	private _pendingText = "";
	private _firstOutputAt: number | undefined;
	private _lastCountAt = 0;
	private _countedLength = 0;
	private _pendingCount: Promise<void> | undefined;
	private _timer: ReturnType<typeof setInterval> | undefined;

	constructor(private readonly statusBarItem: vscode.StatusBarItem) {}

	/** Record a streamed output part (text or reasoning). Other part types are ignored. */
	record(text: string): void {
		if (!text) {
			return;
		}
		if (this._firstOutputAt === undefined) {
			this._firstOutputAt = Date.now();
			this._timer = setInterval(() => this.render(), REFRESH_INTERVAL_MS);
		}
		this._text += text;
		this._pendingText += text;
		this.scheduleCount();
	}

	/**
	 * Stop live updates and leave the final rate in place. The status bar keeps showing the
	 * last rate until the next response starts, so it always reflects the most recent generation.
	 */
	async finish(): Promise<void> {
		if (this._timer) {
			clearInterval(this._timer);
			this._timer = undefined;
		}
		if (this._pendingCount) {
			await this._pendingCount;
		}
		if (this._firstOutputAt === undefined) {
			return;
		}
		// Recount the full text once so the final figure is exact.
		if (this._countedLength < this._text.length) {
			this._tokens = await textTokenLength(this._text);
			this._countedLength = this._text.length;
		}
		this.render();
	}

	private scheduleCount(): void {
		const now = Date.now();
		if (this._pendingCount || now - this._lastCountAt < RECOUNT_INTERVAL_MS) {
			return;
		}
		// Count only the text received since the last pass so a long response is not
		// re-tokenized in full every interval.
		const delta = this._pendingText;
		this._pendingText = "";
		this._lastCountAt = now;
		this._pendingCount = textTokenLength(delta)
			.then((count) => {
				this._tokens += count;
				this._countedLength = this._text.length - this._pendingText.length;
			})
			.catch(() => undefined)
			.finally(() => {
				this._pendingCount = undefined;
			});
	}

	private render(): void {
		if (this._firstOutputAt === undefined) {
			return;
		}
		const now = Date.now();
		const elapsedSec = (now - this._firstOutputAt) / 1000;
		if (elapsedSec <= 0) {
			return;
		}
		const rate = this._tokens / elapsedSec;
		this.statusBarItem.text = `$(pulse) ${rate.toFixed(1)} tok/s`;
		this.statusBarItem.backgroundColor = undefined;
		tokenRateHistory.push({ at: now, tokensPerSecond: rate });
	}
}
