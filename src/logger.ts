import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import * as vscode from "vscode";

type LogLevel = "off" | "debug" | "info" | "warn" | "error";

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
	off: -1,
	debug: 0,
	info: 1,
	warn: 2,
	error: 3,
};

const LOG_RETENTION_DAYS = 7;
const SENSITIVE_HEADER_KEYS = ["Authorization", "x-api-key", "x-goog-api-key"];
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

class Logger {
	private _level: LogLevel = "off";
	private _logDir = "";
	private _initialized = false;
	private _lastCleanupAt = 0;
	private _pendingLines: string[] = [];
	private _flushTimer: NodeJS.Timeout | undefined;
	private _writing = false;

	/**
	 * Initialize the logger: read config, ensure log directory exists.
	 */
	init(): void {
		this._logDir = path.join(os.homedir(), ".copilot", "modelbridge", "logs");
		this.reloadConfig();
		this.ensureLogDir();
		this._initialized = true;
	}

	/**
	 * Reload log level from VS Code configuration.
	 */
	reloadConfig(): void {
		const config = vscode.workspace.getConfiguration();
		this._level = config.get<LogLevel>("modelbridge.logLevel", "off");
	}

	debug(tag: string, data: Record<string, unknown>): void {
		if (this._level === "off" || LOG_LEVEL_PRIORITY[this._level] > LOG_LEVEL_PRIORITY.debug) {
			return;
		}
		this.write("debug", tag, data);
	}

	info(tag: string, data: Record<string, unknown>): void {
		if (this._level === "off" || LOG_LEVEL_PRIORITY[this._level] > LOG_LEVEL_PRIORITY.info) {
			return;
		}
		this.write("info", tag, data);
	}

	warn(tag: string, data: Record<string, unknown>): void {
		if (this._level === "off" || LOG_LEVEL_PRIORITY[this._level] > LOG_LEVEL_PRIORITY.warn) {
			return;
		}
		this.write("warn", tag, data);
	}

	error(tag: string, data: Record<string, unknown>): void {
		if (this._level === "off" || LOG_LEVEL_PRIORITY[this._level] > LOG_LEVEL_PRIORITY.error) {
			return;
		}
		this.write("error", tag, data);
	}

	/**
	 * Sanitize sensitive headers: show only first 4 chars + "***" for auth-related keys.
	 */
	sanitizeHeaders(headers: Record<string, string>): Record<string, string> {
		const sanitized: Record<string, string> = {};
		const sensitiveKeys = new Set(SENSITIVE_HEADER_KEYS.map((key) => key.toLowerCase()));
		for (const [key, value] of Object.entries(headers)) {
			if (sensitiveKeys.has(key.toLowerCase())) {
				// Extract the token part after "Bearer " if present
				const tokenPrefix = value.startsWith("Bearer ") ? "Bearer " : "";
				const token = value.startsWith("Bearer ") ? value.slice(7) : value;
				if (token.length <= 4) {
					sanitized[key] = tokenPrefix + "***";
				} else {
					sanitized[key] = tokenPrefix + token.slice(0, 4) + "***";
				}
			} else {
				sanitized[key] = value;
			}
		}
		return sanitized;
	}

	/**
	 * Sanitize any object that may contain headers deeply.
	 * Looks for "headers" keys at any level and sanitates them.
	 */
	sanitizeData(data: Record<string, unknown>): Record<string, unknown> {
		const result: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(data)) {
			if (key === "headers" && value && typeof value === "object" && !Array.isArray(value)) {
				result[key] = this.sanitizeHeaders(value as Record<string, string>);
			} else if (value && typeof value === "object" && !Array.isArray(value)) {
				result[key] = this.sanitizeData(value as Record<string, unknown>);
			} else {
				result[key] = value;
			}
		}
		return result;
	}

	private ensureLogDir(): void {
		if (!fs.existsSync(this._logDir)) {
			fs.mkdirSync(this._logDir, { recursive: true });
		}
	}

	private getLogFilePath(): string {
		const now = new Date();
		const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
		return path.join(this._logDir, `modelbridge-${dateStr}.log`);
	}

	private write(level: string, tag: string, data: Record<string, unknown>): void {
		if (!this._initialized) {
			return;
		}

		const sanitizedData = this.sanitizeData(data);
		const logEntry = {
			ts: new Date().toISOString(),
			level,
			tag,
			data: sanitizedData,
		};

		const line = JSON.stringify(logEntry) + "\n";
		this._pendingLines.push(line);
		// Batch writes so a streaming response does not issue one synchronous fs call per SSE chunk.
		if (!this._flushTimer) {
			this._flushTimer = setTimeout(() => {
				this._flushTimer = undefined;
				void this.flush();
			}, 50);
		}
	}

	private async flush(): Promise<void> {
		if (this._writing || this._pendingLines.length === 0) {
			return;
		}
		this._writing = true;
		const lines = this._pendingLines.join("");
		this._pendingLines = [];
		const filePath = this.getLogFilePath();
		try {
			await fs.promises.appendFile(filePath, lines, "utf8");
			this.maybeCleanOldLogs();
		} catch (e) {
			console.error("[ModelBridge Logger] Failed to write log:", e);
		} finally {
			this._writing = false;
			if (this._pendingLines.length > 0 && !this._flushTimer) {
				this._flushTimer = setTimeout(() => {
					this._flushTimer = undefined;
					void this.flush();
				}, 50);
			}
		}
	}

	private maybeCleanOldLogs(): void {
		const now = Date.now();
		if (now - this._lastCleanupAt < CLEANUP_INTERVAL_MS) {
			return;
		}
		this._lastCleanupAt = now;
		this.cleanOldLogs();
	}

	private cleanOldLogs(): void {
		try {
			if (!fs.existsSync(this._logDir)) {
				return;
			}

			const files = fs.readdirSync(this._logDir);
			const now = new Date();
			const cutoffTime = now.getTime() - LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000;

			for (const file of files) {
				// Extract date from filename: modelbridge-YYYYMMDD.log
				const match = file.match(/^modelbridge-(\d{4})(\d{2})(\d{2})\.log$/);
				if (!match) {
					continue;
				}

				const year = parseInt(match[1], 10);
				const month = parseInt(match[2], 10) - 1; // JS months are 0-indexed
				const day = parseInt(match[3], 10);
				const fileDate = new Date(year, month, day);

				if (fileDate.getTime() < cutoffTime) {
					const filePath = path.join(this._logDir, file);
					fs.unlinkSync(filePath);
				}
			}
		} catch (e) {
			console.error("[ModelBridge Logger] Failed to clean old logs:", e);
		}
	}
}

export const logger = new Logger();
