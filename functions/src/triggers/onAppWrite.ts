import { firestore } from "firebase-functions/v2";
import { getFirestore, FieldValue, type Firestore } from "firebase-admin/firestore";
import { createLogger } from "../lib/logger.js";

let _db: Firestore;
function db() { return _db ??= getFirestore(); }

export const onAppWrite = firestore.onDocumentWritten(
  "accounts/{accountId}/apps/{appId}",
  async (event) => {
    const { accountId, appId } = event.params;
    const log = createLogger("onAppWrite", `${accountId}:${appId}`);
    const done = log.time("trigger");

    const beforeData = event.data?.before?.data();
    const afterData = event.data?.after?.data();

    log.info("App document written", {
      accountId,
      appId,
      wasDelete: !afterData,
      beforeStatus: beforeData?.status ?? null,
      afterStatus: afterData?.status ?? null,
      beforeSlug: beforeData?.slug ?? null,
      afterSlug: afterData?.slug ?? null,
    });

    if (!afterData) {
      if (beforeData?.slug) {
        log.info("App deleted — cleaning up slug reservation", {
          slug: beforeData.slug,
        });
        await db().doc(`slugs/${beforeData.slug}`).delete();
        log.info("Slug reservation deleted", { slug: beforeData.slug });
      }
      done();
      return;
    }

    // Skip slug management for draft apps with empty slugs
    if (afterData.slug && afterData.slug !== beforeData?.slug) {
      if (beforeData?.slug) {
        log.info("Slug changed, removing old reservation", {
          oldSlug: beforeData.slug,
          newSlug: afterData.slug,
        });
        await db().doc(`slugs/${beforeData.slug}`).delete();
      }
      await db().doc(`slugs/${afterData.slug}`).set({
        accountId,
        appId,
        createdAt: FieldValue.serverTimestamp(),
      });
      log.info("Slug reserved", { slug: afterData.slug, accountId, appId });
    }

    const wasPublished = beforeData?.status !== "published" && afterData.status === "published";
    const contentChanged = beforeData?.status === "published" && afterData.status === "published" &&
      afterData.updatedAt !== beforeData.updatedAt;

    if (wasPublished || contentChanged) {
      log.info("Creating version snapshot", {
        reason: wasPublished ? "first_publish" : "content_update",
        appId,
        slug: afterData.slug,
      });

      const versionsSnap = await db()
        .collection(`accounts/${accountId}/apps/${appId}/versions`)
        .orderBy("version", "desc")
        .limit(1)
        .get();

      const nextVersion = versionsSnap.empty ? 1 : (versionsSnap.docs[0].data().version + 1);

      await db().collection(`accounts/${accountId}/apps/${appId}/versions`).doc(`${nextVersion}`).set({
        version: nextVersion,
        appId,
        accountId,
        snapshot: afterData,
        publishedAt: FieldValue.serverTimestamp(),
        publishedBy: afterData.lastModifiedBy ?? "system",
      });

      await db().doc(`accounts/${accountId}/apps/${appId}`).update({
        publishedVersion: nextVersion,
        publishedAt: FieldValue.serverTimestamp(),
      });

      log.info("Version snapshot created", {
        version: nextVersion,
        appId,
        slug: afterData.slug,
      });
    }

    done();
  }
);
