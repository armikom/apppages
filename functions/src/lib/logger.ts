/**
 * Backend structured logger for Cloud Functions.
 *
 * Uses Cloud Functions logger (which maps to Cloud Logging severity levels)
 * with structured JSON payloads for filtering in Google Cloud Console.
 *
 * Features:
 * - Severity-mapped structured logging
 * - Request-scoped correlation via X-Request-ID / trace headers
 * - Automatic timing for async operations
 * - Child loggers for sub-modules
 */

import { logger as functionsLogger } from "firebase-functions";
import {
  type LogLevel,
  type LogEntry,
  serializeError,
} from "@apppages/shared";

const SEVERITY_MAP: Record<LogLevel, "DEBUG" | "INFO" | "WARNING" | "ERROR"> = {
  debug: "DEBUG",
  info: "INFO",
  warn: "WARNING",
  error: "ERROR",
};

export interface Logger {
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, err?: unknown, data?: Record<string, unknown>): void;
  time(label: string): () => number;
  child(subModule: string): Logger;
}

export function createLogger(module: string, requestId?: string): Logger {
  function log(
    level: LogLevel,
    message: string,
    data?: Record<string, unknown>,
    err?: unknown,
    duration?: number
  ): void {
    const entry: Record<string, unknown> = {
      severity: SEVERITY_MAP[level],
      module,
      message,
      ...(requestId ? { requestId } : {}),
      ...(data ?? {}),
      ...(duration !== undefined ? { durationMs: duration } : {}),
      ...(err ? { error: serializeError(err) } : {}),
    };

    switch (level) {
      case "debug":
        functionsLogger.debug(message, entry);
        break;
      case "info":
        functionsLogger.info(message, entry);
        break;
      case "warn":
        functionsLogger.warn(message, entry);
        break;
      case "error":
        functionsLogger.error(message, entry);
        break;
    }
  }

  return {
    debug(message, data) {
      log("debug", message, data);
    },
    info(message, data) {
      log("info", message, data);
    },
    warn(message, data) {
      log("warn", message, data);
    },
    error(message, err, data) {
      log("error", message, data, err);
    },
    time(label: string) {
      const start = Date.now();
      log("debug", `${label} started`);
      return () => {
        const duration = Date.now() - start;
        log("info", `${label} completed`, undefined, undefined, duration);
        return duration;
      };
    },
    child(subModule: string) {
      return createLogger(`${module}:${subModule}`, requestId);
    },
  };
}

/** Extract a request ID from incoming HTTP request headers */
export function getRequestId(req: {
  get: (header: string) => string | undefined;
}): string {
  return (
    req.get("x-request-id") ??
    req.get("x-cloud-trace-context")?.split("/")[0] ??
    generateId()
  );
}

function generateId(): string {
  return (
    Math.random().toString(36).substring(2, 10) + Date.now().toString(36)
  );
}
