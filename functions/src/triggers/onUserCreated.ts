import * as functions from "firebase-functions/v1";
import { getFirestore, FieldValue, type Firestore } from "firebase-admin/firestore";
import { createLogger } from "../lib/logger.js";

let _db: Firestore;
function db() { return _db ??= getFirestore(); }

export const onUserCreated = functions.auth.user().onCreate(async (user) => {
  const { uid, email, displayName, photoURL } = user;
  const log = createLogger("onUserCreated", uid);
  const done = log.time("userSetup");

  log.info("New user sign-up detected", {
    uid,
    email: email ?? "none",
    displayName: displayName ?? "none",
    provider: user.providerData?.[0]?.providerId ?? "unknown",
  });

  const batch = db().batch();

  const userRef = db().doc(`users/${uid}`);
  batch.set(userRef, {
    uid,
    displayName: displayName ?? email?.split("@")[0] ?? "User",
    email: email ?? "",
    photoURL: photoURL ?? null,
    role: "user",
    plan: "free",
    defaultAccountId: uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  log.debug("Prepared user profile doc", { uid });

  const accountRef = db().doc(`accounts/${uid}`);
  batch.set(accountRef, {
    id: uid,
    name: `${displayName ?? email?.split("@")[0] ?? "User"}'s Apps`,
    ownerId: uid,
    plan: "free",
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  log.debug("Prepared account doc", { accountId: uid });

  const memberRef = db().doc(`accounts/${uid}/members/${uid}`);
  batch.set(memberRef, {
    uid,
    role: "owner",
    email: email ?? "",
    displayName: displayName ?? email?.split("@")[0] ?? "User",
    joinedAt: FieldValue.serverTimestamp(),
  });
  log.debug("Prepared member doc");

  try {
    await batch.commit();
    done();
    log.info("User onboarding completed", { uid, email: email ?? "none" });
  } catch (err) {
    log.error("User onboarding failed", err, { uid });
    throw err;
  }
});
