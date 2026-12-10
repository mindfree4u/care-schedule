# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Master Gate & Default Deny**: All Firestore paths are denied by default (`allow read, write: if false`). Only `/months/{yearMonth}` and `/admins/{userId}` are exposed with explicit rules.
2. **Verified Admin Identity**: Only verified Google-authenticated users (`request.auth.token.email_verified == true`) listed in `/admins/{uid}` or matching the bootstrapped admin email (`mindfree4u2@gmail.com`) may create, update, delete, or read draft monthly schedules.
3. **Immutable Audit & Ownership Fields**: `ownerUid`, `yearMonth`, and `createdAt` on `/months/{yearMonth}` and `uid`, `addedByUid`, `createdAt` on `/admins/{userId}` are immutable after creation.
4. **Server Timestamps Only**: `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
5. **Path & Bounded Payload Protection**: Document IDs must match strict regex (`^[0-9]{4}-(0[1-9]|1[0-2])$` for months, `^[a-zA-Z0-9_\-]+$` <= 128 chars for admin UIDs), and `staff` / `editorUids` arrays are strictly size-bounded.
6. **Public Read Isolation**: Unauthenticated or non-admin users may only `get` or `list` `/months/{yearMonth}` documents whose `status == 'published'`. Draft schedules and `/admins` documents are strictly protected.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Write**: Creating `/months/2027-01` with `request.auth == null`.
2. **Non-Admin Signed-In Write**: Creating `/months/2027-01` as a regular verified user not in `/admins` and not the bootstrap admin.
3. **Unverified Email Spoof**: Writing `/months/2027-01` with `email: "mindfree4u2@gmail.com"` and `email_verified: false`.
4. **Shadow / Ghost Field Injection**: Creating `/months/2027-01` with an extra `{ isVerified: true }` field.
5. **ID Poisoning**: Creating `/months/../../../../etc/passwd` or `/months/2027-13`.
6. **Spoofed Owner UID**: Creating `/months/2027-01` where `ownerUid != request.auth.uid`.
7. **Client-Spoofed Timestamp**: Creating or updating `/months/2027-01` with a hardcoded past/future `createdAt` or `updatedAt != request.time`.
8. **Immutable Field Tampering**: Updating `ownerUid`, `yearMonth`, or `createdAt` on an existing `/months/2026-12` document.
9. **Blanket Draft List / Scrape**: Listing `/months` without `status == 'published'` as a non-admin user.
10. **Oversized Staff Array / Type Poisoning**: Updating `staff` with `[]` (empty), `> 100` rows, or `[123]` (non-map element).
11. **Self-Assigned Admin Escalation**: A non-admin user attempting `create` on `/admins/$(request.auth.uid)`.
12. **Admin List Scraping**: Calling `list` on `/admins` even when signed in.
