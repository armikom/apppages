import { firestore } from "firebase-functions/v2";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import type { SmtpSettings } from "@apppages/shared";
import { sendMail } from "../lib/mailer.js";
import { createLogger } from "../lib/logger.js";

let _db: Firestore;
function db() { return _db ??= getFirestore(); }

export const onRequestCreated = firestore.onDocumentCreated(
  "accounts/{accountId}/apps/{appId}/requests/{requestId}",
  async (event) => {
    const { accountId, appId, requestId } = event.params;
    const log = createLogger("onRequestCreated", `${accountId}:${appId}:${requestId}`);

    const data = event.data?.data();
    if (!data) {
      log.warn("No data in created request");
      return;
    }

    log.info("New request created", {
      accountId,
      appId,
      requestId,
      type: data.type,
      email: data.email,
    });

    // Check if SMTP is configured and enabled
    const smtpDoc = await db().doc(`accounts/${accountId}/settings/smtp`).get();
    if (!smtpDoc.exists) {
      log.info("No SMTP settings configured, skipping email notification");
      return;
    }

    const smtp = smtpDoc.data() as SmtpSettings;
    if (!smtp.enabled) {
      log.info("SMTP notifications disabled, skipping email");
      return;
    }

    // Get app info for the email
    const appDoc = await db().doc(`accounts/${accountId}/apps/${appId}`).get();
    const appData = appDoc.exists ? appDoc.data()! : null;
    const appName = appData?.name ?? "Unknown App";
    const slug = appData?.slug ?? "";

    // Get account owner's email to send the notification to
    const membersSnap = await db()
      .collection(`accounts/${accountId}/members`)
      .where("role", "==", "owner")
      .limit(1)
      .get();

    if (membersSnap.empty) {
      log.warn("No account owner found, skipping notification");
      return;
    }

    const ownerData = membersSnap.docs[0].data();
    const ownerEmail = ownerData.email;

    const typeLabel = data.type === "support" ? "Support Message"
      : data.type === "data_deletion" ? "Data Deletion Request"
      : "Account Deletion Request";

    const statusColor = "#3b82f6";

    const dashboardUrl = `https://armikom-app-pages.web.app/apps/${appId}/inbox`;

    try {
      await sendMail(smtp, {
        to: ownerEmail,
        subject: `[${appName}] New ${typeLabel}`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px 16px;">
            <div style="border-bottom: 3px solid ${statusColor}; padding-bottom: 16px; margin-bottom: 20px;">
              <h2 style="margin: 0; color: #111; font-size: 18px;">New ${typeLabel}</h2>
              <p style="margin: 4px 0 0; color: #666; font-size: 14px;">${appName}</p>
            </div>

            <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
              <tr>
                <td style="padding: 8px 0; color: #666; width: 120px; vertical-align: top;">Type</td>
                <td style="padding: 8px 0; color: #111; font-weight: 500;">${typeLabel}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0; color: #666; vertical-align: top;">From</td>
                <td style="padding: 8px 0; color: #111;">${data.email}${data.username ? ` (${data.username})` : ""}</td>
              </tr>
              ${data.reason ? `
              <tr>
                <td style="padding: 8px 0; color: #666; vertical-align: top;">Reason</td>
                <td style="padding: 8px 0; color: #111;">${escapeHtml(data.reason)}</td>
              </tr>` : ""}
              ${data.message ? `
              <tr>
                <td style="padding: 8px 0; color: #666; vertical-align: top;">Message</td>
                <td style="padding: 8px 0; color: #111;">${escapeHtml(data.message)}</td>
              </tr>` : ""}
            </table>

            <div style="margin-top: 24px;">
              <a href="${dashboardUrl}" style="display: inline-block; padding: 10px 24px; background: ${statusColor}; color: #fff; text-decoration: none; border-radius: 6px; font-size: 14px; font-weight: 500;">
                View in Dashboard
              </a>
            </div>

            <p style="margin-top: 32px; color: #999; font-size: 12px;">
              This notification was sent by AppPages because a new ${typeLabel.toLowerCase()} was submitted for ${appName}.
            </p>
          </div>
        `,
        text: `New ${typeLabel} for ${appName}\n\nFrom: ${data.email}${data.username ? ` (${data.username})` : ""}\n${data.reason ? `Reason: ${data.reason}\n` : ""}${data.message ? `Message: ${data.message}\n` : ""}\n\nView in dashboard: ${dashboardUrl}`,
      });

      log.info("Email notification sent", { to: ownerEmail, type: data.type, appId });

      // Mark the request as notified
      await db().doc(`accounts/${accountId}/apps/${appId}/requests/${requestId}`).update({
        emailNotifiedAt: new Date(),
      });
    } catch (err: any) {
      log.error("Failed to send email notification", err, {
        to: ownerEmail,
        type: data.type,
        appId,
        smtpHost: smtp.host,
      });
    }
  }
);

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
