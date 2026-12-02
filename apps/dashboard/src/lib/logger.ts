/**
 * Frontend structured logger for the AppPages dashboard.
 *
 * Features:
 * - Leveled logging (debug/info/warn/error)
 * - Module-scoped child loggers
 * - Correlation IDs for tracing user flows
 * - Automatic user/account context injection
 * - Performance timing helpers
 * - Session & page-view tracking
 */

import {
  type LogLevel,
  type LogEntry,
  LOG_LEVELS,
  serializeError,
  shouldLog,
} from "@apppages/shared";

const MIN_LEVEL: LogLevel =
  (import.meta.env.VITE_LOG_LEVEL as LogLevel) ??
  (import.meta.env.DEV ? "debug" : "info");

let _correlationId: string | undefined;
let _userId: string | undefined;
let _accountId: string | undefined;
let _sessionId: string;

function generateId(): string {
  return Math.random().toString(36).substring(2, 10) + Date.now().toString(36);
}

_sessionId = generateId();

const CONSOLE_METHODS: Record<LogLevel, (...args: unknown[]) => void> = {
  debug: console.debug,
  info: console.info,
  warn: console.warn,
  error: console.error,
};

const LEVEL_COLORS: Record<LogLevel, string> = {
  debug: "color:#9CA3AF",
  info: "color:#3B82F6",
  warn: "color:#F59E0B",
  error: "color:#EF4444",
};

function emit(entry: LogEntry): void {
  if (!shouldLog(entry.level, MIN_LEVEL)) return;

  const color = LEVEL_COLORS[entry.level];
  const prefix = `%c[${entry.level.toUpperCase()}]%c [${entry.module}]`;
  const args: unknown[] = [prefix, color, "color:inherit", entry.message];

  if (entry.data && Object.keys(entry.data).length > 0) {
    args.push(entry.data);
  }
  if (entry.error) {
    args.push(entry.error);
  }
  if (entry.duration !== undefined) {
    args.push(`(${entry.duration}ms)`);
  }

  CONSOLE_METHODS[entry.level](...args);
}

export interface Logger {
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, err?: unknown, data?: Record<string, unknown>): void;
  time(label: string): () => void;
  child(subModule: string): Logger;
}

export function createLogger(module: string): Logger {
  function log(
    level: LogLevel,
    message: string,
    data?: Record<string, unknown>,
    err?: unknown,
    duration?: number
  ): void {
    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      module,
      message,
      correlationId: _correlationId,
      userId: _userId,
      accountId: _accountId,
      data: { ...data, sessionId: _sessionId },
      error: serializeError(err),
      duration,
    };
    emit(entry);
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
      const start = performance.now();
      log("debug", `⏱ ${label} started`);
      return () => {
        const duration = Math.round(performance.now() - start);
        log("info", `⏱ ${label} completed`, undefined, undefined, duration);
      };
    },
    child(subModule: string) {
      return createLogger(`${module}:${subModule}`);
    },
  };
}

/** Set the current user context — called on auth state change */
export function setLoggerUserContext(userId?: string, accountId?: string): void {
  _userId = userId;
  _accountId = accountId;
}

/** Start a new correlation ID for a user flow (e.g., create-app wizard) */
export function startCorrelation(label?: string): string {
  _correlationId = generateId();
  const root = createLogger("correlation");
  root.debug(`Correlation started${label ? `: ${label}` : ""}`, {
    correlationId: _correlationId,
  });
  return _correlationId;
}

/** Clear the correlation ID */
export function endCorrelation(): void {
  _correlationId = undefined;
}

/** Track a page navigation */
export function logPageView(path: string): void {
  const log = createLogger("router");
  log.info("Page view", { path, referrer: document.referrer });
}

/** Global error handler setup — call once at app init */
export function installGlobalErrorHandlers(): void {
  const log = createLogger("global");

  window.addEventListener("error", (event) => {
    log.error("Uncaught error", event.error, {
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    log.error("Unhandled promise rejection", event.reason);
  });

  log.info("Global error handlers installed", {
    sessionId: _sessionId,
    userAgent: navigator.userAgent,
    url: window.location.href,
  });
}
