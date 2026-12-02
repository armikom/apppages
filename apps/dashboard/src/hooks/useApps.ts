import { useState, useEffect, useCallback } from "react";
import {
  collection,
  doc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
} from "firebase/firestore";
import { getFunctions, httpsCallable, connectFunctionsEmulator } from "firebase/functions";
import { db } from "../lib/firebase";
import { useAuth } from "./useAuth";
import { createLogger } from "../lib/logger";
import type { AppData, DraftAppInput } from "@apppages/shared";

const log = createLogger("useApps");

const functions = getFunctions(undefined, "us-central1");
if (import.meta.env.VITE_USE_EMULATORS === "true") {
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
}

export function useApps() {
  const { profile } = useAuth();
  const [apps, setApps] = useState<AppData[]>([]);
  const [loading, setLoading] = useState(true);

  const accountId = profile?.defaultAccountId;

  useEffect(() => {
    if (!accountId) {
      log.debug("No accountId, clearing apps list");
      setApps([]);
      setLoading(false);
      return;
    }

    log.info("Subscribing to apps collection", { accountId });
    const q = query(
      collection(db, `accounts/${accountId}/apps`),
      orderBy("updatedAt", "desc")
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const appList = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        })) as AppData[];
        setApps(appList);
        setLoading(false);
        log.info("Apps snapshot received", {
          count: appList.length,
          appIds: appList.map((a) => a.id),
        });
      },
      (err) => {
        log.error("Apps snapshot listener error", err, { accountId });
        setLoading(false);
      }
    );

    return () => {
      log.debug("Unsubscribing from apps collection", { accountId });
      unsubscribe();
    };
  }, [accountId]);

  const createApp = useCallback(
    async (data: Partial<AppData>) => {
      if (!accountId) throw new Error("No account");

      const slug = data.slug!;
      log.info("Creating app via Cloud Function", { slug, name: data.name, accountId });
      const done = log.time(`createApp:${slug}`);
      try {
        const createAppFn = httpsCallable<Partial<AppData>, { appId: string; slug: string }>(functions, "createApp");
        const result = await createAppFn(data);
        done();
        log.info("App created successfully", { slug, appId: result.data.appId });
      } catch (err: any) {
        const message = err?.message || "App creation failed";
        log.error("App creation failed", err, { slug, accountId });
        throw new Error(message);
      }
    },
    [accountId]
  );

  const createDraft = useCallback(
    async (data: DraftAppInput): Promise<string> => {
      if (!accountId) throw new Error("No account");

      log.info("Creating draft app via Cloud Function", { name: data.name, accountId });
      const done = log.time(`createDraft:${data.name}`);
      try {
        const createDraftFn = httpsCallable<DraftAppInput, { appId: string }>(functions, "createDraftApp");
        const result = await createDraftFn(data);
        done();
        log.info("Draft app created successfully", { appId: result.data.appId });
        return result.data.appId;
      } catch (err: any) {
        const message = err?.message || "Draft creation failed";
        log.error("Draft creation failed", err, { accountId });
        throw new Error(message);
      }
    },
    [accountId]
  );

  const updateDraft = useCallback(
    async (appId: string, data: Partial<AppData> & { wizardStep?: number }) => {
      if (!accountId) throw new Error("No account");
      log.info("Updating draft app", { appId, fields: Object.keys(data) });
      try {
        await updateDoc(doc(db, `accounts/${accountId}/apps/${appId}`), {
          ...data,
          updatedAt: serverTimestamp(),
        });
        log.info("Draft app updated successfully", { appId });
      } catch (err) {
        log.error("Draft update failed", err, { appId, accountId });
        throw err;
      }
    },
    [accountId]
  );

  const finalizeDraft = useCallback(
    async (appId: string, data: Partial<AppData>): Promise<{ appId: string; slug: string }> => {
      if (!accountId) throw new Error("No account");
      log.info("Finalizing draft app via Cloud Function", { appId, accountId });
      const done = log.time(`finalizeDraft:${appId}`);
      try {
        const finalizeFn = httpsCallable<Partial<AppData> & { appId: string }, { appId: string; slug: string }>(
          functions,
          "finalizeDraftApp"
        );
        const result = await finalizeFn({ ...data, appId });
        done();
        log.info("Draft app finalized successfully", { appId, slug: result.data.slug });
        return result.data;
      } catch (err: any) {
        const message = err?.message || "Finalization failed";
        log.error("Draft finalization failed", err, { appId, accountId });
        throw new Error(message);
      }
    },
    [accountId]
  );

  const updateApp = useCallback(
    async (appId: string, data: Partial<AppData>) => {
      if (!accountId) throw new Error("No account");
      log.info("Updating app", { appId, fields: Object.keys(data) });
      try {
        await updateDoc(doc(db, `accounts/${accountId}/apps/${appId}`), {
          ...data,
          updatedAt: serverTimestamp(),
        });
        log.info("App updated successfully", { appId });
      } catch (err) {
        log.error("App update failed", err, { appId, accountId });
        throw err;
      }
    },
    [accountId]
  );

  const publishApp = useCallback(
    async (appId: string) => {
      if (!accountId) throw new Error("No account");
      log.info("Publishing app", { appId, accountId });
      try {
        await updateDoc(doc(db, `accounts/${accountId}/apps/${appId}`), {
          status: "published",
          updatedAt: serverTimestamp(),
        });
        log.info("App published successfully", { appId });
      } catch (err) {
        log.error("App publish failed", err, { appId, accountId });
        throw err;
      }
    },
    [accountId]
  );

  const deleteApp = useCallback(
    async (appId: string) => {
      if (!accountId) throw new Error("No account");
      log.warn("Deleting app", { appId, accountId });
      try {
        await deleteDoc(doc(db, `accounts/${accountId}/apps/${appId}`));
        log.info("App deleted successfully", { appId });
      } catch (err) {
        log.error("App deletion failed", err, { appId, accountId });
        throw err;
      }
    },
    [accountId]
  );

  const duplicateApp = useCallback(
    async (sourceApp: AppData, newSlug: string) => {
      log.info("Duplicating app", { sourceAppId: sourceApp.id, newSlug });
      const { id, slug, status, publishedVersion, publishedAt, createdAt, updatedAt, ...rest } = sourceApp;
      await createApp({ ...rest, slug: newSlug, name: `${sourceApp.name} (Copy)` });
      log.info("App duplicated successfully", { sourceAppId: sourceApp.id, newSlug });
    },
    [createApp]
  );

  return { apps, loading, createApp, createDraft, updateDraft, finalizeDraft, updateApp, publishApp, deleteApp, duplicateApp };
}
