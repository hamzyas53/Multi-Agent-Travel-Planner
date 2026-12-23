import { z } from "zod";
import { savedItinerarySchema } from "../schemas/itinerary";
import {
  maxHistoryRuns,
  monitoringRecordSchema,
  type MonitoringRecord,
} from "../schemas/run";
import type { Review, Revision } from "../planner/revision";
import { itineraryDocument, restoreDocument } from "./exchange";

const databaseName = "multi-agent-travel-planner";
const storeName = "workspace";
const checkpointKey = "checkpoint";
const historyKey = "recent-runs";
const savedPrefix = "saved/";
const historySchema = z.array(monitoringRecordSchema).max(maxHistoryRuns);
const rowSchema = z.strictObject({ key: z.string(), value: z.unknown() });

export function savedKey({ tripId, revision }: Revision) {
  return `${savedPrefix}${tripId}/${revision}`;
}

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (!globalThis.indexedDB) throw new Error("IndexedDB is unavailable.");
    const request = indexedDB.open(databaseName, 1);
    let blocked = false;
    request.onupgradeneeded = () =>
      request.result.createObjectStore(storeName, { keyPath: "key" });
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Local storage is blocked by another tab."));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
  });
}

async function transact<T>(
  mode: IDBTransactionMode,
  operate: (store: IDBObjectStore, result: (value: T) => void) => void,
) {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () =>
        reject(tx.error ?? new Error("Local storage transaction stopped."));
      try {
        operate(tx.objectStore(storeName), (result) => {
          value = result;
        });
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}

export async function listLocal() {
  const rows = await transact<unknown[]>("readonly", (store, result) => {
    const request = store.getAll();
    request.onsuccess = () => result(request.result);
  });
  const saved: { key: string; review: Review }[] = [];
  let checkpoint: Review | undefined;
  let history: MonitoringRecord[] = [];
  let corrupted = 0;
  for (const value of rows) {
    try {
      const row = rowSchema.parse(value);
      if (row.key === checkpointKey) checkpoint = restoreDocument(row.value);
      else if (row.key === historyKey) history = historySchema.parse(row.value);
      else if (row.key.startsWith(savedPrefix)) {
        const review = restoreDocument(row.value);
        if (savedKey(review.revision) !== row.key)
          throw new Error("Mismatched local key.");
        saved.push({ key: row.key, review });
      }
    } catch {
      corrupted++;
    }
  }
  saved.sort((a, b) =>
    b.review.revision.createdAt.localeCompare(a.review.revision.createdAt),
  );
  return { saved, checkpoint, history, corrupted };
}

export async function saveApproved(review: Review) {
  const value = itineraryDocument(review);
  const current = restoreDocument(value);
  if (!current.complete || current.revision.approval.status !== "approved")
    throw new Error("Only complete, approved revisions can be saved.");
  savedItinerarySchema.parse({
    schemaVersion: 1,
    itinerary: { ...current.revision, validation: current.validation },
  });
  const row = {
    key: savedKey(review.revision),
    value,
  };
  await transact<void>("readwrite", (store) => {
    store.add(row);
  });
}

export async function saveCheckpoint(review: Review) {
  const value = itineraryDocument({
    ...review,
    revision: { ...review.revision, approval: { status: "pending" } },
  });
  await transact<void>("readwrite", (store) => {
    store.put({ key: checkpointKey, value });
  });
}

export async function deleteLocal(key: string) {
  await transact<void>("readwrite", (store) => {
    store.delete(key);
  });
}

export const clearRunHistory = () => deleteLocal(historyKey);

export async function addRunSummary(record: MonitoringRecord) {
  const summary = monitoringRecordSchema.parse(record);
  await transact<void>("readwrite", (store) => {
    const request = store.get(historyKey);
    request.onsuccess = () => {
      const previous = historySchema.safeParse(request.result?.value);
      const history = previous.success ? previous.data : [];
      store.put({
        key: historyKey,
        value: [
          summary,
          ...history.filter(({ runId }) => runId !== summary.runId),
        ].slice(0, maxHistoryRuns),
      });
    };
  });
}
