import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue, type Firestore } from "firebase-admin/firestore";
import { appDataSchema } from "@apppages/shared";
import { createLogger } from "./lib/logger.js";

let _db: Firestore;
function db() { return _db ??= getFirestore(); }

export const createApp = onCall(
  { region: "us-central1", memory: "256MiB" },
  async (request) => {
    const log = createLogger("createApp");

    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Authentication required");
    }

    const uid = request.auth.uid;
    log.info("Create app request", { uid });

    // Validate input with shared schema
    const parsed = appDataSchema.safeParse(request.data);
    if (!parsed.success) {
      log.warn("Validation failed", { uid, errors: parsed.error.flatten() });
      throw new HttpsError("invalid-argument", "Validation failed", parsed.error.flatten());
    }

    const data = parsed.data;
    const slug = data.slug;

    // Look up user profile to get their account
    const userDoc = await db().doc(`users/${uid}`).get();
    if (!userDoc.exists) {
      log.warn("User profile not found", { uid });
      throw new HttpsError("not-found", "User profile not found");
    }

    const accountId = userDoc.data()!.defaultAccountId as string;
    if (!accountId) {
      log.warn("User has no account", { uid });
      throw new HttpsError("failed-precondition", "No account found for user");
    }

    // Verify user is a member of the account
    const memberDoc = await db().doc(`accounts/${accountId}/members/${uid}`).get();
    if (!memberDoc.exists) {
      log.warn("User is not a member of account", { uid, accountId });
      throw new HttpsError("permission-denied", "You are not a member of this account");
    }

    // Reserve slug + create app in a transaction
    const appId = await db().runTransaction(async (transaction) => {
      const slugRef = db().doc(`slugs/${slug}`);
      const slugDoc = await transaction.get(slugRef);

      if (slugDoc.exists) {
        throw new HttpsError("already-exists", "Slug is already taken");
      }

      const appRef = db().collection(`accounts/${accountId}/apps`).doc();

      transaction.set(slugRef, {
        accountId,
        appId: appRef.id,
        createdAt: FieldValue.serverTimestamp(),
      });

      transaction.set(appRef, {
        ...data,
        accountId,
        status: "draft",
        publishedVersion: null,
        publishedAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      return appRef.id;
    });

    log.info("App created", { uid, accountId, appId, slug });

    return { appId, slug };
  }
);
