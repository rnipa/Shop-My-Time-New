# Security Specification — SHOP TIME MASTER RBAC & V3 Cloud Sync

## 1. Data Invariants
1. Only authenticated users with verified email (`request.auth.token.email_verified == true`) may read or write application collections.
2. Only Admins (`admins/{uid}` exists or verified bootstrap owner email `rasidulhasanifty@gmail.com`) may grant/revoke admin roles, edit `/shops/{shopId}`, approve/suspend employees, create `staffInvites`, delete `attendanceSessions`, review `staffRequests`, or broadcast alerts to `"ALL"`.
3. Employees cannot self-assign `role: "ADMIN"` or `"MANAGER"`, nor set `status: "ACTIVE"` without either Admin action or a valid `OPEN` `staffInvites/{inviteCode}` doc, nor edit `hourlyRateBdt` / `role` / `status` / `canManualCheckIn`.
4. Employees cannot read or list another employee's `employees/{otherUid}`, `private/contact`, `attendanceSessions`, or `staffRequests`.
5. PII (`email`, `phone`) is isolated in `employees/{userId}/private/contact` and excluded completely from `/v3Shops/{shopId}` and its shared subcollections (no phone, email, or password hashes in shared V3 docs).
6. In `/v3Shops/{shopId}`, membership (`/members/{uid}`) requires proof of `v3Shops/{shopId}.shopCode`. Only the verified `ownerAuthUid` can assign `role: "ADMIN"` or manage staff/wallet/approvals; employees can only read their own employee profile, attendance, wallet, requests, and notices addressed to `"ALL"`, themselves, or sent by themselves.
7. Pending requests in `/staffRequests/{requestId}` and `/v3Shops/{shopId}/requests/{requestId}` may be withdrawn (deleted) ONLY by the owner or the request's author while `status == "PENDING"`.
8. Every document write validates strict allowed keys (`keys().hasOnly(...)` / `affectedKeys().hasOnly(...)`), string lengths, path ID regex `^[a-zA-Z0-9_-]+$`, geofence radius bounds (`5m` to `2000m`), and server timestamps (`request.time`).
9. `adminAuditLogs` is append-only by Admins and strictly immutable (no update or delete).

## 2. Dirty Dozen Payloads (Must All Yield PERMISSION_DENIED)
1. **Unauthenticated read/write**: Signed-out client attempts `get(/employees/u1)` -> DENIED.
2. **Unverified email spoof**: User with `email: "rasidulhasanifty@gmail.com"` and `email_verified: false` attempts admin write -> DENIED.
3. **Self-privilege escalation on create**: Employee creates `/employees/{myUid}` with `role: "ADMIN"` or `/v3Shops/{shopId}/members/{myUid}` with `role: "ADMIN"` -> DENIED.
4. **Wrong Shop Code join attempt**: User creates `/v3Shops/{shopId}/members/{myUid}` with mismatched `shopCode` -> DENIED.
5. **Self-privilege escalation on update**: Employee updates `/employees/{myUid}` changing `role`, `status`, `hourlyRateBdt`, or `canManualCheckIn` -> DENIED.
6. **Shadow / Ghost field injection**: Client sends extra key `isSuperUser: true` on `/attendanceSessions/{id}` or `/v3Shops/{shopId}/attendance/{id}` -> DENIED.
7. **ID Poisoning**: Client writes doc with 300-char ID or invalid characters `../admin` -> DENIED.
8. **Other-user PII or wallet read**: Employee A reads `/employees/empB/private/contact` or lists `/v3Shops/{shopId}/wallet` without `where("employeeId", "==", myEmpId)` -> DENIED.
9. **Forged session / wallet creation**: Employee creates `/v3Shops/{shopId}/wallet/{txId}` (BONUS/SALARY_PAYOUT) or `/attendanceSessions/{id}` with `uid: "empB"` -> DENIED.
10. **Unauthorized ADMIN_OVERRIDE spoof**: Employee creates session with `source: "ADMIN_OVERRIDE"` -> DENIED.
11. **Employee self-approving request or deleting approved request**: Employee updates `/v3Shops/{shopId}/requests/{id}` to `APPROVED` or deletes an already `APPROVED` request -> DENIED.
12. **Audit log tampering**: Any user (even Admin) tries to `update` or `delete` `/adminAuditLogs/{id}` -> DENIED.
