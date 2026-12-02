import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue, type Firestore } from "firebase-admin/firestore";
import { draftAppSchema } from "@apppages/shared";
import { createLogger } from "./lib/logger.js";

let _db: Firestore;
function db() { return _db ??= getFirestore(); }

export const createDraftApp = onCall(
  { region: "us-central1", memory: "256MiB" },
  async (request) => {
    const log = createLogger("createDraftApp");

    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Authentication required");
    }

    const uid = request.auth.uid;
    log.info("Create draft app request", { uid });

    const parsed = draftAppSchema.safeParse(request.data);
    if (!parsed.success) {
      log.warn("Validation failed", { uid, errors: parsed.error.flatten() });
      throw new HttpsError("invalid-argument", "Validation failed", parsed.error.flatten());
    }

    const data = parsed.data;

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

    const memberDoc = await db().doc(`accounts/${accountId}/members/${uid}`).get();
    if (!memberDoc.exists) {
      log.warn("User is not a member of account", { uid, accountId });
      throw new HttpsError("permission-denied", "You are not a member of this account");
    }

    const appRef = db().collection(`accounts/${accountId}/apps`).doc();

    await appRef.set({
      ...data,
      slug: "",
      accountId,
      status: "draft",
      wizardStep: 0,
      publishedVersion: null,
      publishedAt: null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    log.info("Draft app created", { uid, accountId, appId: appRef.id, name: data.name });

    return { appId: appRef.id };
  }
);
