/**
 * Payload-First Security Rules Specification Test Suite
 * Verifies the "Dirty Dozen" adversarial payloads against firestore.rules.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Write',
    operation: 'create',
    path: '/months/2027-01',
    auth: null,
    payload: { yearMonth: '2027-01', title: '2027년 1월 근무표', status: 'draft' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Non-Admin Signed-In Write',
    operation: 'create',
    path: '/months/2027-01',
    auth: { uid: 'user-123', email: 'staff@example.com', email_verified: true },
    payload: { yearMonth: '2027-01', title: 'Unauthorized', status: 'published' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unverified Email Spoof',
    operation: 'create',
    path: '/months/2027-01',
    auth: { uid: 'spoof-uid', email: 'mindfree4u2@gmail.com', email_verified: false },
    payload: { yearMonth: '2027-01', title: 'Spoof', status: 'draft' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow Ghost Field Injection',
    operation: 'create',
    path: '/months/2027-01',
    auth: { uid: 'admin-uid', email: 'mindfree4u2@gmail.com', email_verified: true },
    payload: { yearMonth: '2027-01', title: 'Valid', status: 'draft', ghostField: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Invalid Month Path ID Poisoning',
    operation: 'create',
    path: '/months/2027-13',
    auth: { uid: 'admin-uid', email: 'mindfree4u2@gmail.com', email_verified: true },
    payload: { yearMonth: '2027-13', title: 'Invalid Month', status: 'draft' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Spoofed Owner UID on Create',
    operation: 'create',
    path: '/months/2027-01',
    auth: { uid: 'admin-uid', email: 'mindfree4u2@gmail.com', email_verified: true },
    payload: { yearMonth: '2027-01', ownerUid: 'other-uid', title: 'Test', status: 'draft' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Client-Spoofed Timestamp',
    operation: 'create',
    path: '/months/2027-01',
    auth: { uid: 'admin-uid', email: 'mindfree4u2@gmail.com', email_verified: true },
    payload: { yearMonth: '2027-01', ownerUid: 'admin-uid', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Immutable Field Mutation on Update',
    operation: 'update',
    path: '/months/2026-12',
    auth: { uid: 'admin-uid', email: 'mindfree4u2@gmail.com', email_verified: true },
    payload: { ownerUid: 'hijacked-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Unfiltered Draft Read by Non-Admin',
    operation: 'get',
    path: '/months/2027-01-draft',
    auth: { uid: 'user-123', email: 'staff@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Invalid Staff Array Type Poisoning',
    operation: 'update',
    path: '/months/2026-12',
    auth: { uid: 'admin-uid', email: 'mindfree4u2@gmail.com', email_verified: true },
    payload: { staff: ['not-a-map'] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Self-Assigned Admin Escalation',
    operation: 'create',
    path: '/admins/user-123',
    auth: { uid: 'user-123', email: 'staff@example.com', email_verified: true },
    payload: { uid: 'user-123', label: 'Self Admin', addedByUid: 'user-123' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Admin Registry List Scraping',
    operation: 'list',
    path: '/admins',
    auth: { uid: 'user-123', email: 'staff@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];
