import { initializeApp } from "firebase/app";
import { GoogleAuthProvider, getAuth } from "firebase/auth";
import {
  Firestore,
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";

const app = initializeApp(firebaseConfig);

let dbInstance: Firestore;
try {
  dbInstance = initializeFirestore(
    app,
    { experimentalForceLongPolling: true, ignoreUndefinedProperties: true },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  try {
    dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  } catch {
    dbInstance = getFirestore(app);
  }
}
export const db = dbInstance;
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export const BOOTSTRAP_OWNER_EMAIL = "rasidulhasanifty@gmail.com";

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isFirestoreUnavailableError(error: unknown): boolean {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code || "").toLowerCase()
      : "";
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  if (msg.includes("permission-denied") || msg.includes("missing or insufficient permissions")) {
    return false;
  }
  return (
    code === "unavailable" ||
    code === "deadline-exceeded" ||
    msg.includes("unavailable") ||
    msg.includes("could not reach cloud firestore backend") ||
    msg.includes("client is offline") ||
    msg.includes("the operation could not be completed") ||
    msg.includes("network error") ||
    msg.includes("failed to get document from server")
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;

export async function testConnection(): Promise<{ ok: boolean; offline?: boolean; error?: string }> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ok: false, offline: true, error: "offline" };
  }
  if (connectionTested) return { ok: true };
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, "test", "connection"));
    return { ok: true };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code || "")
        : "";
    if (
      code === "not-found" ||
      code === "permission-denied" ||
      msg.includes("not-found") ||
      msg.includes("permission-denied")
    ) {
      return { ok: true };
    }
    if (msg.toLowerCase().includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
      connectionTested = false;
      return { ok: false, offline: true, error: msg };
    }
    if (isFirestoreUnavailableError(error) || msg.toLowerCase().includes("timeout")) {
      connectionTested = false;
      return { ok: false, offline: true, error: msg };
    }
    return { ok: true };
  }
}

if (typeof window !== "undefined") {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    void disableNetwork(dbInstance).catch(() => undefined);
  }
  window.addEventListener("offline", () => {
    void disableNetwork(dbInstance).catch(() => undefined);
  });
  window.addEventListener("online", () => {
    void enableNetwork(dbInstance)
      .then(() => {
        if (!connectionTested) {
          void testConnection();
        }
      })
      .catch(() => undefined);
  });
}

