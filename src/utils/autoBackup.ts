export interface AutoBackupEntry {
  id: string;
  shopId: string;
  createdAt: number;
  label: string;
  sizeBytes: number;
  employeeCount: number;
  attendanceCount: number;
  walletCount: number;
  payloadJson: string;
}

const STORAGE_PREFIX = "stm_auto_backups_v1_";
const MAX_SNAPSHOTS = 7;
const MAX_SINGLE_BYTES = 750 * 1024; // Safety cap to stay well below WebView localStorage quota

function storageKey(shopId: string): string {
  return `${STORAGE_PREFIX}${shopId}`;
}

export function listAutoBackups(shopId: string): AutoBackupEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey(shopId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAutoBackupSnapshot(
  shopId: string,
  backupPayload: Record<string, unknown>,
  label = "Auto",
  onlyIfOlderThanMs = 6 * 60 * 60 * 1000
): AutoBackupEntry | null {
  if (typeof window === "undefined") return null;
  try {
    const existing = listAutoBackups(shopId);
    const now = Date.now();
    if (
      onlyIfOlderThanMs > 0 &&
      existing.length > 0 &&
      now - existing[0].createdAt < onlyIfOlderThanMs
    ) {
      return existing[0];
    }

    const payloadJson = JSON.stringify(backupPayload);
    const sizeBytes = new Blob([payloadJson]).size;
    if (sizeBytes > MAX_SINGLE_BYTES) {
      return null;
    }

    const employees = Array.isArray(backupPayload.employees) ? backupPayload.employees.length : 0;
    const attendance = Array.isArray(backupPayload.attendanceLogs)
      ? backupPayload.attendanceLogs.length
      : 0;
    const wallets = Array.isArray(backupPayload.walletTransactions)
      ? backupPayload.walletTransactions.length
      : 0;

    const entry: AutoBackupEntry = {
      id: `bk_${now}`,
      shopId,
      createdAt: now,
      label,
      sizeBytes,
      employeeCount: employees,
      attendanceCount: attendance,
      walletCount: wallets,
      payloadJson,
    };

    // Trim oldest entries if storage gets tight
    let nextList = [entry, ...existing].slice(0, MAX_SNAPSHOTS);
    while (nextList.length > 0) {
      try {
        window.localStorage.setItem(storageKey(shopId), JSON.stringify(nextList));
        return entry;
      } catch {
        nextList = nextList.slice(0, nextList.length - 1);
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function deleteAutoBackupSnapshot(shopId: string, id: string): AutoBackupEntry[] {
  const next = listAutoBackups(shopId).filter((e) => e.id !== id);
  try {
    window.localStorage.setItem(storageKey(shopId), JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
