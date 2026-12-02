import { onRequest } from "firebase-functions/v2/https";
import { getFirestore, FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { publicRequestSchema } from "@apppages/shared";
import crypto from "crypto";
import { createLogger, getRequestId } from "./lib/logger.js";

let _db: Firestore;
function db() { return _db ??= getFirestore(); }

/** Simple in-memory rate limiter (per function instance) */
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW = 60_000; // 1 minute
const RATE_LIMIT_MAX = 5; // 5 requests per window per key

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(key);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW });
    return false;
  }
  entry.count++;
  return entry.count > RATE_LIMIT_MAX;
}

function getClientIp(req: { ip?: string; get: (h: string) => string | undefined }): string {
  return req.get("x-forwarded-for")?.split(",")[0]?.trim() ?? req.ip ?? "unknown";
}

/** Parse URL-encoded form body */
function parseFormBody(body: unknown): Record<string, string> {
  if (typeof body === "object" && body !== null) return body as Record<string, string>;
  if (typeof body === "string") {
    const params = new URLSearchParams(body);
    const result: Record<string, string> = {};
    for (const [key, value] of params) {
      result[key] = value;
    }
    return result;
  }
  return {};
}

export const api = onRequest(
  { region: "us-central1", memory: "256MiB" },
  async (req, res) => {
    const requestId = getRequestId(req);
    const log = createLogger("api", requestId);
    const done = log.time("request");

    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.set("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
      log.debug("CORS preflight");
      res.status(204).send("");
      return;
    }

    log.info("Incoming API request", {
      method: req.method,
      path: req.path,
      contentType: req.get("content-type"),
      ip: getClientIp(req),
    });

    const match = req.path.match(/^\/api\/request\/([a-z0-9-]+)$/);
    if (!match || req.method !== "POST") {
      log.warn("Route not matched", { path: req.path, method: req.method });
      res.status(404).json({ error: "Not found" });
      done();
      return;
    }

    const slug = match[1];
    const clientIp = getClientIp(req);

    const isFormPost = req.get("content-type")?.includes("application/x-www-form-urlencoded");

    const rateLimitKey = `${clientIp}:${slug}`;
    if (isRateLimited(rateLimitKey)) {
      log.warn("Rate limited", { slug, clientIp, rateLimitKey });
      if (isFormPost) {
        res.redirect(303, `/p/${slug}/support?error=rate_limit`);
        done();
        return;
      }
      res.status(429).json({ error: "Too many requests. Please try again later." });
      done();
      return;
    }

    log.info("Processing request submission", { slug, clientIp });

    const slugDoc = await db().doc(`slugs/${slug}`).get();
    if (!slugDoc.exists) {
      log.warn("Slug not found", { slug });
      if (isFormPost) {
        res.redirect(303, `/p/${slug}/support?error=not_found`);
        done();
        return;
      }
      res.status(404).json({ error: "App not found" });
      done();
      return;
    }

    const { accountId, appId } = slugDoc.data() as { accountId: string; appId: string };
    log.debug("Slug resolved", { slug, accountId, appId });

    const appDoc = await db().doc(`accounts/${accountId}/apps/${appId}`).get();
    if (!appDoc.exists) {
      log.warn("App doc not found", { accountId, appId });
      if (isFormPost) {
        res.redirect(303, `/p/${slug}/support?error=not_found`);
        done();
        return;
      }
      res.status(404).json({ error: "App not found" });
      done();
      return;
    }

    const appData = appDoc.data()!;
    if (appData.status !== "published") {
      log.info("App not published, rejecting request", { slug, status: appData.status });
      if (isFormPost) {
        res.redirect(303, `/p/${slug}/support?error=not_found`);
        done();
        return;
      }
      res.status(404).json({ error: "App not found" });
      done();
      return;
    }

    const body = parseFormBody(req.body);
    const parsed = publicRequestSchema.safeParse(body);
    if (!parsed.success) {
      log.warn("Request validation failed", {
        slug,
        errors: parsed.error.flatten(),
      });
      if (isFormPost) {
        const formType = body.type || "support";
        const redirectPage = formType === "support" ? "support" : formType === "data_deletion" ? "delete-data" : "delete-account";
        res.redirect(303, `/p/${slug}/${redirectPage}?error=validation`);
        done();
        return;
      }
      res.status(400).json({ error: "Validation failed", details: parsed.error.flatten() });
      done();
      return;
    }

    const { email, username, reason, message, type } = parsed.data;
    log.info("Request validated", { slug, type, email });

    if (type === "data_deletion" && !appData.dataDeletionEnabled) {
      log.warn("Data deletion not enabled for app", { slug, appId });
      if (isFormPost) {
        res.redirect(303, `/p/${slug}/delete-data?error=generic`);
        done();
        return;
      }
      res.status(400).json({ error: "Data deletion is not enabled for this app" });
      done();
      return;
    }

    const confirmationToken = crypto.randomBytes(32).toString("hex");

    const requestRef = db().collection(`accounts/${accountId}/apps/${appId}/requests`).doc();
    await requestRef.set({
      type,
      status: "pending_confirmation",
      email,
      username: username || null,
      reason: reason || null,
      message: message || null,
      confirmationToken,
      confirmedAt: null,
      notes: null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      resolvedAt: null,
      appId,
      accountId,
    });

    const confirmUrl = `/api/confirm/${requestRef.id}?token=${confirmationToken}`;
    log.info("Request created", {
      requestId: requestRef.id,
      type,
      email,
      slug,
      accountId,
      appId,
      confirmUrl,
    });

    if (isFormPost) {
      const redirectPage = type === "support" ? "support" : type === "data_deletion" ? "delete-data" : "delete-account";
      log.info("Redirecting form submission", { redirectPage });
      res.redirect(303, `/p/${slug}/${redirectPage}?success=true`);
      done();
      return;
    }

    res.status(201).json({
      message: "Request submitted. Please check your email to confirm.",
      requestId: requestRef.id,
    });
    done();
    log.info("API response sent", { status: 201, requestId: requestRef.id });
  }
);
