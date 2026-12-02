import { useState, useEffect } from "react";
import { collectionGroup, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../lib/firebase";
import { useAuth } from "./useAuth";
import { createLogger } from "../lib/logger";

const log = createLogger("useUnprocessedCounts");

/**
 * Listens to all requests across all apps in the user's account
 * and returns a map of appId → unprocessed count (status = "new" or "pending_confirmation").
 * Also returns the total unprocessed count across all apps.
 */
export function useUnprocessedCounts() {
  const { profile } = useAuth();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);

  const accountId = profile?.defaultAccountId;

  useEffect(() => {
    if (!accountId) {
      setCounts({});
      setTotal(0);
      return;
    }

    log.debug("Subscribing to unprocessed request counts", { accountId });

    // Use collectionGroup query on "requests" filtered by accountId
    // Status "new" means confirmed but unprocessed; "pending_confirmation" means just submitted
    const q = query(
      collectionGroup(db, "requests"),
      where("accountId", "==", accountId),
      where("status", "in", ["new", "pending_confirmation"])
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const countMap: Record<string, number> = {};
        for (const doc of snapshot.docs) {
          const appId = doc.data().appId as string;
          countMap[appId] = (countMap[appId] || 0) + 1;
        }
        const totalCount = Object.values(countMap).reduce((a, b) => a + b, 0);
        setCounts(countMap);
        setTotal(totalCount);
        log.debug("Unprocessed counts updated", { totalCount, apps: Object.keys(countMap).length });
      },
      (err) => {
        log.error("Unprocessed counts listener error", err, { accountId });
      }
    );

    return () => {
      log.debug("Unsubscribing from unprocessed counts");
      unsubscribe();
    };
  }, [accountId]);

  return { counts, total };
}
