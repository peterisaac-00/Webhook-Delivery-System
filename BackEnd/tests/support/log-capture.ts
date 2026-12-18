import { Writable } from "node:stream";

import type { Logger } from "pino";

import {
  createLogger,
  type LogLevel,
} from "../../src/logging/logger";

export interface CapturedLogRecord {
  level: number;
  time: number;
  pid?: number;
  hostname?: string;
  msg?: string;
  [key: string]: unknown;
}

export interface LogCapture {
  logger: Logger;
  /** Raw JSON lines written by the logger. */
  lines: string[];
  /** All raw output joined, convenient for absence assertions. */
  text(): string;
  /** Parsed JSON log records. */
  records(): CapturedLogRecord[];
  /** Removes everything captured so far. */
  clear(): void;
}

/** In-memory Pino destination for asserting structured JSON log output. */
export function createLogCapture(level: LogLevel = "info"): LogCapture {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      for (const line of chunk.toString("utf8").split("\n")) {
        if (line.trim() !== "") {
          lines.push(line);
        }
      }
      callback();
    },
  });

  const logger = createLogger({ level, destination: stream });

  return {
    logger,
    lines,
    text() {
      return lines.join("\n");
    },
    records() {
      return lines.map((line) => JSON.parse(line) as CapturedLogRecord);
    },
    clear() {
      lines.length = 0;
    },
  };
}
