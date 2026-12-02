/** One sample of generation speed. */
export interface RateSample {
	/** Epoch milliseconds when the sample was taken. */
	readonly at: number;
	/** Tokens per second at that moment. */
	readonly tokensPerSecond: number;
}

/** Maximum samples kept. At one sample per refresh (500ms) this is about 30 minutes of streaming. */
export const RATE_HISTORY_CAPACITY = 3600;

/**
 * Bounded history of generation speed samples, shared by the tracker and the status bar tooltip.
 * Only the most recent samples are kept, so memory stays flat across long sessions.
 */
export class TokenRateHistory {
	private readonly _samples: RateSample[] = [];
	private _latest: RateSample | undefined;
	private readonly _listeners = new Set<(sample: RateSample) => void>();

	/** The most recent sample, or undefined before any generation has produced output. */
	get latest(): RateSample | undefined {
		return this._latest;
	}

	/** Record a sample and notify listeners. */
	push(sample: RateSample): void {
		this._samples.push(sample);
		if (this._samples.length > RATE_HISTORY_CAPACITY) {
			this._samples.splice(0, this._samples.length - RATE_HISTORY_CAPACITY);
		}
		this._latest = sample;
		for (const listener of this._listeners) {
			listener(sample);
		}
	}

	/** Samples recorded at or after `sinceMs` (epoch milliseconds), oldest first. */
	since(sinceMs: number): readonly RateSample[] {
		const start = this._samples.findIndex((s) => s.at >= sinceMs);
		return start === -1 ? [] : this._samples.slice(start);
	}

	/** Subscribe to new samples. Returns a function that unsubscribes. */
	onDidPush(listener: (sample: RateSample) => void): () => void {
		this._listeners.add(listener);
		return () => this._listeners.delete(listener);
	}
}

/** Process-wide history used by the tracker and the status bar tooltip. */
export const tokenRateHistory = new TokenRateHistory();
