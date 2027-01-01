import api from "../api/client";

const DB_NAME = "safe-hands-field-queue";
const STORE_NAME = "pending";
let syncPromise = null;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id", autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open the offline photo queue."));
  });
}

async function withStore(mode, callback) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    let result;
    try {
      result = callback(store);
    } catch (error) {
      db.close();
      reject(error);
      return;
    }
    transaction.oncomplete = () => {
      db.close();
      resolve(result?.result);
    };
    transaction.onerror = () => {
      db.close();
      reject(transaction.error || new Error("Could not update the offline photo queue."));
    };
    transaction.onabort = () => {
      db.close();
      reject(transaction.error || new Error("Offline queue update was cancelled."));
    };
  });
}

export async function enqueueOfflineAction(action) {
  if (!("indexedDB" in window)) {
    throw new Error("Offline saving is not available in this browser. Reconnect before uploading.");
  }
  return withStore("readwrite", (store) => store.add({ ...action, queuedAt: Date.now() }));
}

export async function getOfflineActions(userId) {
  const all = await withStore("readonly", (store) => store.getAll());
  return userId ? all.filter((item) => item.userId === userId) : all;
}

export async function syncOfflineActions(userId) {
  if (!navigator.onLine) return { synced: 0, remaining: (await getOfflineActions(userId)).length };
  if (syncPromise) return syncPromise;

  syncPromise = (async () => {
    const actions = await getOfflineActions(userId);
    let synced = 0;
    for (const action of actions) {
      if (!navigator.onLine) break;
      if (action.kind === "photo") {
        const form = new FormData();
        form.append("file", action.file, action.file.name || `${action.slot}.jpg`);
        await api.post(`/uploads/repair-photos/job/${action.bookingId}/${action.slot}`, form);
      } else if (action.kind === "change-order") {
        const form = new FormData();
        form.append("file", action.file, action.file.name || "extra-work.jpg");
        const upload = await api.post(
          `/uploads/repair-photos/job/${action.bookingId}/extra-work`,
          form
        );
        await api.post("/change-orders", {
          bookingId: action.bookingId,
          serviceAddonId: action.serviceAddonId,
          quantity: action.quantity,
          photoUrl: upload.data.url,
        });
      } else if (action.kind === "status") {
        await api.patch(`/bookings/${action.bookingId}/status`, action.body);
      } else {
        throw new Error("The offline queue contains an unsupported action.");
      }
      await withStore("readwrite", (store) => store.delete(action.id));
      synced += 1;
    }
    return { synced, remaining: (await getOfflineActions(userId)).length };
  })();

  try {
    return await syncPromise;
  } finally {
    syncPromise = null;
  }
}
