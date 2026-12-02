import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue, type Firestore } from "firebase-admin/firestore";
import { appDataSchema, slugSchema, RESERVED_SLUGS } from "@apppages/shared";
import { createLogger } from "./lib/logger.js";

let _db: Firestore;
function db() { return _db ??= getFirestore(); }

/**
 * Finalize a draft app: validates all fields with the full schema,
 * reserves the slug atomically, and marks the app as a complete draft
 * ready for publishing.
 */
export const finalizeDraftApp = onCall(
  { region: "us-central1", memory: "256MiB" },
  async (request) => {
    const log = createLogger("finalizeDraftApp");

    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Authentication required");
    }

    const uid = request.auth.uid;
    const appId = request.data?.appId;
    if (!appId || typeof appId !== "string") {
      throw new HttpsError("invalid-argument", "appId is required");
    }

    log.info("Finalize draft app request", { uid, appId });

    const userDoc = await db().doc(`users/${uid}`).get();
    if (!userDoc.exists) {
      throw new HttpsError("not-found", "User profile not found");
    }

    const accountId = userDoc.data()!.defaultAccountId as string;
    if (!accountId) {
      throw new HttpsError("failed-precondition", "No account found for user");
    }

    const memberDoc = await db().doc(`accounts/${accountId}/members/${uid}`).get();
    if (!memberDoc.exists) {
      throw new HttpsError("permission-denied", "You are not a member of this account");
    }

    const appDoc = await db().doc(`accounts/${accountId}/apps/${appId}`).get();
    if (!appDoc.exists) {
      throw new HttpsError("not-found", "App not found");
    }

    const appData = appDoc.data()!;
    if (appData.status !== "draft") {
      throw new HttpsError("failed-precondition", "Only draft apps can be finalized");
    }

    // Merge incoming data with existing app data for full validation
    const mergedData = {
      ...appData,
      ...request.data,
    };
    // Remove fields that are not part of the appDataSchema
    delete mergedData.appId;
    delete mergedData.accountId;
    delete mergedData.status;
    delete mergedData.wizardStep;
    delete mergedData.publishedVersion;
    delete mergedData.publishedAt;
    delete mergedData.createdAt;
    delete mergedData.updatedAt;

    const parsed = appDataSchema.safeParse(mergedData);
    if (!parsed.success) {
      log.warn("Full validation failed", { uid, appId, errors: parsed.error.flatten() });
      throw new HttpsError("invalid-argument", "Validation failed — please complete all required fields", parsed.error.flatten());
    }

    const finalData = parsed.data;
    const slug = finalData.slug;

    // Validate slug separately in case the schema check passed but it's reserved
    const slugResult = slugSchema.safeParse(slug);
    if (!slugResult.success) {
      throw new HttpsError("invalid-argument", slugResult.error.issues[0].message);
    }

    const oldSlug = appData.slug || null;

    // Reserve slug + update app in a transaction
    await db().runTransaction(async (transaction) => {
      // Check new slug availability (if different from current)
      if (slug !== oldSlug) {
        const slugRef = db().doc(`slugs/${slug}`);
        const slugDoc = await transaction.get(slugRef);

        if (slugDoc.exists) {
          const existing = slugDoc.data()!;
          if (existing.appId !== appId) {
            throw new HttpsError("already-exists", "Slug is already taken");
          }
        }

        // Reserve new slug
        transaction.set(slugRef, {
          accountId,
          appId,
          createdAt: FieldValue.serverTimestamp(),
        });

        // Remove old slug reservation if it existed
        if (oldSlug) {
          transaction.delete(db().doc(`slugs/${oldSlug}`));
        }
      }

      // Update the app with validated data
      transaction.update(db().doc(`accounts/${accountId}/apps/${appId}`), {
        ...finalData,
        accountId,
        status: "draft",
        wizardStep: null,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    log.info("Draft app finalized", { uid, accountId, appId, slug });

    return { appId, slug };
  }
);
