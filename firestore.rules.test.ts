// Security Rules TDD Matrix (matches security_spec.md Dirty Dozen payloads)
export const DIRTY_DOZEN_SECURITY_CASES = [
  { id: 1, name: "Unauthenticated read/write on employees or v3Shops", expected: "PERMISSION_DENIED" },
  { id: 2, name: "Unverified email spoof of bootstrap admin", expected: "PERMISSION_DENIED" },
  { id: 3, name: "Employee self-assigning role ADMIN on create", expected: "PERMISSION_DENIED" },
  { id: 4, name: "Joining v3Shops/{shopId}/members with wrong shopCode", expected: "PERMISSION_DENIED" },
  { id: 5, name: "Employee modifying hourlyRateBdt/role/status on update", expected: "PERMISSION_DENIED" },
  { id: 6, name: "Shadow field injection on attendanceSessions or v3Shops", expected: "PERMISSION_DENIED" },
  { id: 7, name: "Path ID poisoning (>128 chars or invalid chars)", expected: "PERMISSION_DENIED" },
  { id: 8, name: "Non-owner reading another employee private PII or wallet", expected: "PERMISSION_DENIED" },
  { id: 9, name: "Employee forging wallet tx or attendance under another uid", expected: "PERMISSION_DENIED" },
  { id: 10, name: "Employee spoofing source ADMIN_OVERRIDE", expected: "PERMISSION_DENIED" },
  { id: 11, name: "Employee self-approving request or deleting non-PENDING request", expected: "PERMISSION_DENIED" },
  { id: 12, name: "Updating or deleting immutable adminAuditLogs", expected: "PERMISSION_DENIED" },
] as const;
