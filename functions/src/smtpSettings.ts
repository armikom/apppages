import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { smtpSettingsSchema } from "@apppages/shared";
import type { SmtpSettings } from "@apppages/shared";
import { verifySmtp, sendMail } from "./lib/mailer.js";
import { createLogger } from "./lib/logger.js";

let _db: Firestore;
function db() { return _db ??= getFirestore(); }

/** Save SMTP settings for the user's account */
export const saveSmtpSettings = onCall(
  { region: "us-central1" },
  async (request) => {
    const log = createLogger("saveSmtpSettings");

    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Must be signed in");
    }

    const uid = request.auth.uid;
    const userDoc = await db().doc(`users/${uid}`).get();
    if (!userDoc.exists) throw new HttpsError("not-found", "User not found");
    const accountId = userDoc.data()!.defaultAccountId as string;

    // Verify the user is the account owner
    const memberDoc = await db().doc(`accounts/${accountId}/members/${uid}`).get();
    if (!memberDoc.exists || memberDoc.data()!.role !== "owner") {
      throw new HttpsError("permission-denied", "Only account owners can configure SMTP");
    }

    const parsed = smtpSettingsSchema.safeParse(request.data);
    if (!parsed.success) {
      throw new HttpsError("invalid-argument", "Invalid SMTP settings", parsed.error.flatten() as any);
    }

    const settings = parsed.data;

    log.info("Saving SMTP settings", { accountId, host: settings.host, port: settings.port });

    const updateData: Record<string, unknown> = {
      host: settings.host,
      port: settings.port,
      secure: settings.secure,
      username: settings.username,
      fromEmail: settings.fromEmail,
      fromName: settings.fromName,
      enabled: settings.enabled,
      updatedAt: new Date(),
      updatedBy: uid,
    };

    // Only update password if provided (allows keeping existing password)
    if (settings.password) {
      updateData.password = settings.password;
    }

    await db().doc(`accounts/${accountId}/settings/smtp`).set(updateData, { merge: true });

    log.info("SMTP settings saved", { accountId });
    return { success: true };
  }
);

/** Test SMTP connection and optionally send a test email */
export const testSmtpSettings = onCall(
  { region: "us-central1" },
  async (request) => {
    const log = createLogger("testSmtpSettings");

    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Must be signed in");
    }

    const uid = request.auth.uid;
    const userDoc = await db().doc(`users/${uid}`).get();
    if (!userDoc.exists) throw new HttpsError("not-found", "User not found");
    const accountId = userDoc.data()!.defaultAccountId as string;

    const memberDoc = await db().doc(`accounts/${accountId}/members/${uid}`).get();
    if (!memberDoc.exists || memberDoc.data()!.role !== "owner") {
      throw new HttpsError("permission-denied", "Only account owners can test SMTP");
    }

    const { sendTestTo, ...smtpData } = request.data as any;

    // If no password in request, fill in from stored settings
    if (!smtpData.password) {
      const existingDoc = await db().doc(`accounts/${accountId}/settings/smtp`).get();
      if (existingDoc.exists) {
        smtpData.password = existingDoc.data()!.password;
      }
    }

    const parsed = smtpSettingsSchema.safeParse(smtpData);
    if (!parsed.success) {
      throw new HttpsError("invalid-argument", "Invalid SMTP settings", parsed.error.flatten() as any);
    }

    const settings = parsed.data as SmtpSettings;

    log.info("Testing SMTP connection", { accountId, host: settings.host, port: settings.port });

    // Step 1: Verify connection
    const verifyResult = await verifySmtp(settings);
    if (!verifyResult.success) {
      log.warn("SMTP verification failed", { accountId, error: verifyResult.error });
      return { success: false, step: "connection", error: verifyResult.error };
    }

    log.info("SMTP connection verified", { accountId });

    // Step 2: Send test email if requested
    if (sendTestTo) {
      try {
        await sendMail(settings, {
          to: sendTestTo,
          subject: "AppPages — SMTP Test Email",
          html: `
            <div style="font-family: -apple-system, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 16px;">
              <h2 style="color: #111; margin-bottom: 8px;">✅ SMTP is working!</h2>
              <p style="color: #444; line-height: 1.6;">
                This test email confirms that your SMTP settings are configured correctly for AppPages notifications.
              </p>
              <p style="color: #888; font-size: 13px; margin-top: 24px;">
                Sent from AppPages • ${new Date().toLocaleString()}
              </p>
            </div>
          `,
          text: "SMTP is working! This test email confirms that your SMTP settings are configured correctly for AppPages notifications.",
        });
        log.info("Test email sent", { accountId, to: sendTestTo });
        return { success: true, step: "email_sent" };
      } catch (err: any) {
        log.warn("Test email send failed", { accountId, error: err.message });
        return { success: false, step: "send", error: err.message };
      }
    }

    return { success: true, step: "connection_ok" };
  }
);

/** Get SMTP settings (without the password) */
export const getSmtpSettings = onCall(
  { region: "us-central1" },
  async (request) => {
    const log = createLogger("getSmtpSettings");

    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Must be signed in");
    }

    const uid = request.auth.uid;
    const userDoc = await db().doc(`users/${uid}`).get();
    if (!userDoc.exists) throw new HttpsError("not-found", "User not found");
    const accountId = userDoc.data()!.defaultAccountId as string;

    const memberDoc = await db().doc(`accounts/${accountId}/members/${uid}`).get();
    if (!memberDoc.exists || memberDoc.data()!.role !== "owner") {
      throw new HttpsError("permission-denied", "Only account owners can view SMTP settings");
    }

    const smtpDoc = await db().doc(`accounts/${accountId}/settings/smtp`).get();
    if (!smtpDoc.exists) {
      return { configured: false };
    }

    const data = smtpDoc.data()!;
    // Never return the password to the client
    return {
      configured: true,
      settings: {
        host: data.host,
        port: data.port,
        secure: data.secure,
        username: data.username,
        fromEmail: data.fromEmail,
        fromName: data.fromName,
        enabled: data.enabled,
      },
    };
  }
);
