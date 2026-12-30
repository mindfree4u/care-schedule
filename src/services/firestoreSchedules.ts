import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  getDaysInYearMonth,
  normalizeShiftsLength,
  normalizeStaffGroup,
  SEED_DECEMBER_2026,
} from '../utils/scheduleHelpers.ts';
import { db, handleFirestoreError, OperationType } from '../firebase.ts';
import type { MonthlySchedule, MonthStatus, StaffGroup, StaffScheduleRow } from '../types/schedule.ts';

export const BOOTSTRAP_ADMIN_EMAIL = 'mindfree4u@gmail.com';
const YEAR_MONTH_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
export const VALID_UID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export interface FirestoreMonthDoc extends MonthlySchedule {
  ownerUid: string;
  editorUids: string[];
  createdAt?: string;
}

export interface AdminUserDoc {
  uid: string;
  label: string;
  email?: string;
  addedByUid: string;
  createdAt: string;
}

export interface AdminRequestDoc {
  uid: string;
  email: string;
  label: string;
  status: 'pending';
  createdAt: string;
}

export interface AnnualLeaveEntry {
  staffId: number;
  name: string;
  days: number[]; // 1-based annual leave day numbers (1..31)
  offDays?: number[]; // 1-based designated off day numbers (1..31)
}

export interface AnnualLeaveDoc {
  yearMonth: string;
  leaves: AnnualLeaveEntry[];
  updatedByUid: string;
  createdAt: string;
  updatedAt: string;
}

function toIsoString(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function sanitizeStaffRowsForBlueprint(
  staff: StaffScheduleRow[],
  yearMonth: string
): StaffScheduleRow[] {
  const daysInMonth = getDaysInYearMonth(yearMonth);
  return staff.slice(0, 100).map((row, index) => {
    const safeId = Number.isInteger(row.id) && row.id >= 1 && row.id <= 9999 ? row.id : index + 1;
    const safeGroup: StaffGroup = normalizeStaffGroup(row.group, safeId);
    const safeName = (row.name || `근무자${index + 1}`).trim().slice(0, 40) || `근무자${index + 1}`;
    const normalized = normalizeShiftsLength(row.shifts || [], daysInMonth).map((s) =>
      typeof s === 'string' ? s.trim().slice(0, 24) : ''
    );
    return {
      id: safeId,
      name: safeName,
      group: safeGroup,
      shifts: normalized,
    };
  });
}

function mapSnapshotDoc(id: string, data: Record<string, unknown>): FirestoreMonthDoc {
  const rawStaff = Array.isArray(data.staff) ? (data.staff as StaffScheduleRow[]) : [];
  const yearMonth = typeof data.yearMonth === 'string' ? data.yearMonth : id;
  return {
    yearMonth,
    title: typeof data.title === 'string' ? data.title : `${yearMonth} 근무표`,
    status: data.status === 'draft' ? 'draft' : 'published',
    notes: typeof data.notes === 'string' ? data.notes : '',
    staff: sanitizeStaffRowsForBlueprint(rawStaff, yearMonth),
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : '',
    editorUids: Array.isArray(data.editorUids) ? (data.editorUids as string[]) : [],
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapAdminUserDoc(id: string, data: Record<string, unknown>): AdminUserDoc {
  return {
    uid: typeof data.uid === 'string' ? data.uid : id,
    label: typeof data.label === 'string' ? data.label : '공동 관리자',
    email: typeof data.email === 'string' && data.email ? data.email : undefined,
    addedByUid: typeof data.addedByUid === 'string' ? data.addedByUid : '',
    createdAt: toIsoString(data.createdAt),
  };
}

function mapAdminRequestDoc(id: string, data: Record<string, unknown>): AdminRequestDoc {
  return {
    uid: typeof data.uid === 'string' ? data.uid : id,
    email: typeof data.email === 'string' ? data.email : '',
    label: typeof data.label === 'string' ? data.label : '관리자 요청',
    status: 'pending',
    createdAt: toIsoString(data.createdAt),
  };
}

export async function checkIsAdminUser(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (user.email === BOOTSTRAP_ADMIN_EMAIL) return true;
  const path = `admins/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export function subscribeMyAdminStatus(
  user: User | null,
  onStatus: (isAdmin: boolean) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!user || !user.emailVerified) {
    onStatus(false);
    return () => {};
  }
  if (user.email === BOOTSTRAP_ADMIN_EMAIL) {
    onStatus(true);
    return () => {};
  }
  const path = `admins/${user.uid}`;
  return onSnapshot(
    doc(db, 'admins', user.uid),
    (snap) => {
      onStatus(snap.exists());
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export function subscribeMonths(
  user: User | null,
  isAdmin: boolean,
  onMonths: (docs: FirestoreMonthDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const monthsCol = collection(db, 'months');

  if (isAdmin && user && user.emailVerified && user.email === BOOTSTRAP_ADMIN_EMAIL) {
    return onSnapshot(
      query(monthsCol),
      (snapshot) => {
        const list = snapshot.docs
          .map((d) => mapSnapshotDoc(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));
        onMonths(list);
      },
      (error) => {
        if (onError) onError(error);
        handleFirestoreError(error, OperationType.LIST, 'months');
      }
    );
  }

  if (isAdmin && user && user.emailVerified) {
    const publishedMap = new Map<string, FirestoreMonthDoc>();
    const editorMap = new Map<string, FirestoreMonthDoc>();
    const emitMerged = () => {
      const merged = new Map<string, FirestoreMonthDoc>([...publishedMap, ...editorMap]);
      const list = Array.from(merged.values()).sort((a, b) =>
        b.yearMonth.localeCompare(a.yearMonth)
      );
      onMonths(list);
    };

    const unsubPublished = onSnapshot(
      query(monthsCol, where('status', '==', 'published')),
      (snapshot) => {
        publishedMap.clear();
        snapshot.docs.forEach((d) => {
          const mapped = mapSnapshotDoc(d.id, d.data() as Record<string, unknown>);
          publishedMap.set(mapped.yearMonth, mapped);
        });
        emitMerged();
      },
      (error) => {
        if (onError) onError(error);
        handleFirestoreError(error, OperationType.LIST, 'months');
      }
    );

    const unsubEditor = onSnapshot(
      query(monthsCol, where('editorUids', 'array-contains', user.uid)),
      (snapshot) => {
        editorMap.clear();
        snapshot.docs.forEach((d) => {
          const mapped = mapSnapshotDoc(d.id, d.data() as Record<string, unknown>);
          editorMap.set(mapped.yearMonth, mapped);
        });
        emitMerged();
      },
      (error) => {
        if (onError) onError(error);
        handleFirestoreError(error, OperationType.LIST, 'months');
      }
    );

    return () => {
      unsubPublished();
      unsubEditor();
    };
  }

  return onSnapshot(
    query(monthsCol, where('status', '==', 'published')),
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => mapSnapshotDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));
      onMonths(list);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.LIST, 'months');
    }
  );
}

export async function createMonthInFirestore(
  schedule: MonthlySchedule,
  uid: string
): Promise<void> {
  if (!YEAR_MONTH_RE.test(schedule.yearMonth)) {
    throw new Error('올바르지 않은 연월 형식입니다.');
  }
  const path = `months/${schedule.yearMonth}`;
  const cleanStaff = sanitizeStaffRowsForBlueprint(schedule.staff, schedule.yearMonth);
  const payload: Record<string, unknown> = {
    yearMonth: schedule.yearMonth,
    title: schedule.title.trim().slice(0, 80) || `${schedule.yearMonth} 근무표`,
    status: schedule.status === 'published' ? 'published' : 'draft',
    notes: (schedule.notes || '').trim().slice(0, 300),
    staff: cleanStaff,
    editorUids: [uid],
    ownerUid: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'months', schedule.yearMonth), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateMonthInFirestore(
  schedule: MonthlySchedule,
  uid: string,
  existingEditorUids: string[] = []
): Promise<void> {
  if (!YEAR_MONTH_RE.test(schedule.yearMonth)) {
    throw new Error('올바르지 않은 연월 형식입니다.');
  }
  const path = `months/${schedule.yearMonth}`;
  const cleanStaff = sanitizeStaffRowsForBlueprint(schedule.staff, schedule.yearMonth);
  const editorUids = Array.from(new Set([...existingEditorUids, uid])).slice(0, 20);

  const payload = {
    title: schedule.title.trim().slice(0, 80) || `${schedule.yearMonth} 근무표`,
    status: schedule.status === 'published' ? 'published' : 'draft',
    notes: (schedule.notes || '').trim().slice(0, 300),
    staff: cleanStaff,
    editorUids,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'months', schedule.yearMonth), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function toggleMonthStatusInFirestore(
  yearMonth: string,
  status: MonthStatus
): Promise<void> {
  const path = `months/${yearMonth}`;
  try {
    await updateDoc(doc(db, 'months', yearMonth), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteMonthInFirestore(yearMonth: string): Promise<void> {
  const path = `months/${yearMonth}`;
  try {
    await deleteDoc(doc(db, 'months', yearMonth));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function recreateMonthInFirestore(
  schedule: MonthlySchedule,
  uid: string
): Promise<boolean> {
  if (!YEAR_MONTH_RE.test(schedule.yearMonth)) {
    throw new Error('올바르지 않은 연월 형식입니다.');
  }
  const path = `months/${schedule.yearMonth}`;
  const monthRef = doc(db, 'months', schedule.yearMonth);
  let existed = false;
  try {
    const snap = await getDoc(monthRef);
    existed = snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (existed) {
    await deleteMonthInFirestore(schedule.yearMonth);
  }
  await createMonthInFirestore(schedule, uid);
  return existed;
}

export async function ensureSeedDecemberInFirestore(uid: string): Promise<void> {
  const path = `months/${SEED_DECEMBER_2026.yearMonth}`;
  try {
    const snap = await getDoc(doc(db, 'months', SEED_DECEMBER_2026.yearMonth));
    if (!snap.exists()) {
      await createMonthInFirestore(SEED_DECEMBER_2026, uid);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export function subscribeAdmins(
  user: User | null,
  isAdmin: boolean,
  onAdmins: (admins: AdminUserDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!user || !user.emailVerified || !isAdmin) {
    onAdmins([]);
    return () => {};
  }

  const adminsCol = collection(db, 'admins');
  const q =
    user.email === BOOTSTRAP_ADMIN_EMAIL
      ? query(adminsCol, limit(50))
      : query(adminsCol, where('addedByUid', '==', user.uid), limit(50));

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => mapAdminUserDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onAdmins(list);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.LIST, 'admins');
    }
  );
}

export async function grantAdminByUid(
  targetUid: string,
  label: string,
  addedByUid: string,
  email?: string
): Promise<void> {
  const cleanUid = targetUid.trim().slice(0, 128);
  if (!VALID_UID_RE.test(cleanUid)) {
    throw new Error('올바르지 않은 UID 형식입니다. 영문·숫자·하이픈(-)·밑줄(_)만 입력해 주세요.');
  }
  const cleanLabel = label.trim().slice(0, 60) || '공동 관리자';
  const cleanEmail = email?.trim().slice(0, 120);
  const path = `admins/${cleanUid}`;
  const adminRef = doc(db, 'admins', cleanUid);

  try {
    const existingSnap = await getDoc(adminRef);
    if (existingSnap.exists()) {
      await updateDoc(adminRef, { label: cleanLabel });
      return;
    }

    const payload: Record<string, unknown> = {
      uid: cleanUid,
      label: cleanLabel,
      addedByUid,
      createdAt: serverTimestamp(),
    };
    if (cleanEmail) {
      payload.email = cleanEmail;
    }
    await setDoc(adminRef, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateAdminLabelInFirestore(
  targetUid: string,
  label: string
): Promise<void> {
  const cleanUid = targetUid.trim().slice(0, 128);
  const cleanLabel = label.trim().slice(0, 60);
  if (!cleanLabel) {
    throw new Error('관리자 이름(메모)을 입력해 주세요.');
  }
  const path = `admins/${cleanUid}`;
  try {
    await updateDoc(doc(db, 'admins', cleanUid), {
      label: cleanLabel,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteAdminInFirestore(targetUid: string): Promise<void> {
  const cleanUid = targetUid.trim().slice(0, 128);
  const path = `admins/${cleanUid}`;
  try {
    await deleteDoc(doc(db, 'admins', cleanUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeMyAdminRequest(
  user: User | null,
  onRequest: (req: AdminRequestDoc | null) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!user || !user.emailVerified) {
    onRequest(null);
    return () => {};
  }
  const path = `adminRequests/${user.uid}`;
  return onSnapshot(
    doc(db, 'adminRequests', user.uid),
    (snap) => {
      if (!snap.exists()) {
        onRequest(null);
        return;
      }
      onRequest(mapAdminRequestDoc(snap.id, snap.data() as Record<string, unknown>));
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export function subscribeAdminRequests(
  isBootstrapAdmin: boolean,
  onRequests: (requests: AdminRequestDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!isBootstrapAdmin) {
    onRequests([]);
    return () => {};
  }
  return onSnapshot(
    query(collection(db, 'adminRequests'), limit(50)),
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => mapAdminRequestDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onRequests(list);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.LIST, 'adminRequests');
    }
  );
}

export async function submitAdminRequest(
  uid: string,
  email: string,
  label: string
): Promise<void> {
  const cleanUid = uid.trim().slice(0, 128);
  const cleanEmail = email.trim().slice(0, 120);
  const cleanLabel = label.trim().slice(0, 60) || cleanEmail.split('@')[0] || '공동 관리자 요청';
  if (!cleanEmail || cleanEmail.length < 3) {
    throw new Error('이메일 정보가 확인되지 않아 권한 요청을 보낼 수 없습니다.');
  }
  const path = `adminRequests/${cleanUid}`;
  try {
    await setDoc(doc(db, 'adminRequests', cleanUid), {
      uid: cleanUid,
      email: cleanEmail,
      label: cleanLabel,
      status: 'pending',
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function cancelAdminRequest(uid: string): Promise<void> {
  const cleanUid = uid.trim().slice(0, 128);
  const path = `adminRequests/${cleanUid}`;
  try {
    await deleteDoc(doc(db, 'adminRequests', cleanUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function approveAdminRequest(
  req: AdminRequestDoc,
  approverUid: string
): Promise<void> {
  const cleanUid = req.uid.trim().slice(0, 128);
  const cleanLabel = req.label.trim().slice(0, 60) || '공동 관리자';
  const cleanEmail = req.email.trim().slice(0, 120);
  const adminRef = doc(db, 'admins', cleanUid);
  const reqRef = doc(db, 'adminRequests', cleanUid);
  const path = `admins/${cleanUid}`;

  try {
    const existingSnap = await getDoc(adminRef);
    const batch = writeBatch(db);
    if (existingSnap.exists()) {
      batch.update(adminRef, { label: cleanLabel });
    } else {
      const payload: Record<string, unknown> = {
        uid: cleanUid,
        label: cleanLabel,
        addedByUid: approverUid,
        createdAt: serverTimestamp(),
      };
      if (cleanEmail) {
        payload.email = cleanEmail;
      }
      batch.set(adminRef, payload);
    }
    batch.delete(reqRef);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function rejectAdminRequest(targetUid: string): Promise<void> {
  const cleanUid = targetUid.trim().slice(0, 128);
  const path = `adminRequests/${cleanUid}`;
  try {
    await deleteDoc(doc(db, 'adminRequests', cleanUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function sanitizeAnnualLeaveEntries(
  entries: AnnualLeaveEntry[],
  yearMonth: string
): AnnualLeaveEntry[] {
  const maxDay = getDaysInYearMonth(yearMonth);
  const byId = new Map<number, AnnualLeaveEntry>();

  for (const raw of entries) {
    const safeId = Number(raw.staffId);
    if (!Number.isInteger(safeId) || safeId < 1 || safeId > 9999) continue;
    const safeName = (raw.name || `근무자${safeId}`).trim().slice(0, 40) || `근무자${safeId}`;
    const safeDays = Array.from(
      new Set(
        (Array.isArray(raw.days) ? raw.days : [])
          .map((d) => Number(d))
          .filter((d) => Number.isInteger(d) && d >= 1 && d <= maxDay)
      )
    ).sort((a, b) => a - b);
    const leaveSet = new Set(safeDays);
    const safeOffDays = Array.from(
      new Set(
        (Array.isArray(raw.offDays) ? raw.offDays : [])
          .map((d) => Number(d))
          .filter((d) => Number.isInteger(d) && d >= 1 && d <= maxDay && !leaveSet.has(d))
      )
    ).sort((a, b) => a - b);

    if (safeDays.length === 0 && safeOffDays.length === 0) continue;
    const existing = byId.get(safeId);
    if (existing) {
      const mergedDays = Array.from(new Set([...existing.days, ...safeDays])).sort((a, b) => a - b);
      const mergedDaySet = new Set(mergedDays);
      const mergedOff = Array.from(
        new Set([...(existing.offDays || []), ...safeOffDays])
      )
        .filter((d) => !mergedDaySet.has(d))
        .sort((a, b) => a - b);
      byId.set(safeId, {
        staffId: safeId,
        name: safeName,
        days: mergedDays,
        ...(mergedOff.length > 0 ? { offDays: mergedOff } : {}),
      });
    } else {
      byId.set(safeId, {
        staffId: safeId,
        name: safeName,
        days: safeDays,
        ...(safeOffDays.length > 0 ? { offDays: safeOffDays } : {}),
      });
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => a.staffId - b.staffId)
    .slice(0, 100);
}

export function annualLeaveEntriesToRecord(
  entries: AnnualLeaveEntry[]
): Record<number, number[]> {
  const map: Record<number, number[]> = {};
  for (const entry of entries) {
    if (entry.days.length > 0) {
      map[entry.staffId] = [...entry.days].sort((a, b) => a - b);
    }
  }
  return map;
}

export function annualLeaveEntriesToOffRecord(
  entries: AnnualLeaveEntry[]
): Record<number, number[]> {
  const map: Record<number, number[]> = {};
  for (const entry of entries) {
    if (Array.isArray(entry.offDays) && entry.offDays.length > 0) {
      map[entry.staffId] = [...entry.offDays].sort((a, b) => a - b);
    }
  }
  return map;
}

export async function getAnnualLeavesFromFirestore(
  yearMonth: string
): Promise<AnnualLeaveEntry[]> {
  if (!YEAR_MONTH_RE.test(yearMonth)) return [];
  const path = `annualLeaves/${yearMonth}`;
  try {
    const snap = await getDoc(doc(db, 'annualLeaves', yearMonth));
    if (!snap.exists()) return [];
    const data = snap.data() as Record<string, unknown>;
    const rawLeaves = Array.isArray(data.leaves) ? (data.leaves as AnnualLeaveEntry[]) : [];
    return sanitizeAnnualLeaveEntries(rawLeaves, yearMonth);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveAnnualLeavesToFirestore(
  yearMonth: string,
  entries: AnnualLeaveEntry[],
  uid: string
): Promise<AnnualLeaveEntry[]> {
  if (!YEAR_MONTH_RE.test(yearMonth)) {
    throw new Error('올바르지 않은 연월 형식입니다.');
  }
  const cleanLeaves = sanitizeAnnualLeaveEntries(entries, yearMonth);
  const path = `annualLeaves/${yearMonth}`;
  const docRef = doc(db, 'annualLeaves', yearMonth);

  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      await updateDoc(docRef, {
        leaves: cleanLeaves,
        updatedByUid: uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        yearMonth,
        leaves: cleanLeaves,
        updatedByUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return cleanLeaves;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

const CUSTOM_SHIFT_CODES_DOC_ID = 'customShiftCodes';

export function sanitizeCustomShiftCodes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.replace(/\|/g, '').trim().slice(0, 16);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
    if (result.length >= 50) break;
  }
  return result;
}

export async function getCustomShiftCodesFromFirestore(): Promise<string[]> {
  const path = `settings/${CUSTOM_SHIFT_CODES_DOC_ID}`;
  try {
    const snap = await getDoc(doc(db, 'settings', CUSTOM_SHIFT_CODES_DOC_ID));
    if (!snap.exists()) return [];
    const data = snap.data() as Record<string, unknown>;
    return sanitizeCustomShiftCodes(data.codes);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveCustomShiftCodesToFirestore(
  codes: string[],
  uid: string
): Promise<string[]> {
  const cleanCodes = sanitizeCustomShiftCodes(codes);
  const path = `settings/${CUSTOM_SHIFT_CODES_DOC_ID}`;
  const docRef = doc(db, 'settings', CUSTOM_SHIFT_CODES_DOC_ID);
  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      await updateDoc(docRef, {
        codes: cleanCodes,
        updatedByUid: uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        codes: cleanCodes,
        updatedByUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return cleanCodes;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export interface BaseTemplateDoc {
  yearMonth: string;
  staff: StaffScheduleRow[];
  notes?: string;
  updatedByUid: string;
  createdAt: string;
  updatedAt: string;
}

export async function getBaseTemplateFromFirestore(
  yearMonth: string
): Promise<BaseTemplateDoc | null> {
  if (!YEAR_MONTH_RE.test(yearMonth)) return null;
  const path = `baseTemplates/${yearMonth}`;
  try {
    const snap = await getDoc(doc(db, 'baseTemplates', yearMonth));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    const rawStaff = Array.isArray(data.staff) ? (data.staff as StaffScheduleRow[]) : [];
    const cleanStaff = sanitizeStaffRowsForBlueprint(rawStaff, yearMonth);
    if (cleanStaff.length === 0) return null;
    return {
      yearMonth,
      staff: cleanStaff,
      ...(typeof data.notes === 'string' && data.notes ? { notes: data.notes } : {}),
      updatedByUid: typeof data.updatedByUid === 'string' ? data.updatedByUid : '',
      createdAt: toIsoString(data.createdAt),
      updatedAt: toIsoString(data.updatedAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveBaseTemplateToFirestore(
  yearMonth: string,
  staff: StaffScheduleRow[],
  uid: string,
  notes?: string
): Promise<BaseTemplateDoc> {
  if (!YEAR_MONTH_RE.test(yearMonth)) {
    throw new Error('올바르지 않은 연월 형식입니다.');
  }
  const cleanStaff = sanitizeStaffRowsForBlueprint(staff, yearMonth);
  if (cleanStaff.length === 0) {
    throw new Error('저장할 근무자 행이 없습니다.');
  }
  const cleanNotes = (notes || '').trim().slice(0, 300);
  const path = `baseTemplates/${yearMonth}`;
  const docRef = doc(db, 'baseTemplates', yearMonth);

  try {
    const snap = await getDoc(docRef);
    const updatePayload: Record<string, unknown> = {
      staff: cleanStaff,
      notes: cleanNotes,
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(docRef, updatePayload);
    } else {
      await setDoc(docRef, {
        yearMonth,
        ...updatePayload,
        createdAt: serverTimestamp(),
      });
    }
    const nowIso = new Date().toISOString();
    return {
      yearMonth,
      staff: cleanStaff,
      ...(cleanNotes ? { notes: cleanNotes } : {}),
      updatedByUid: uid,
      createdAt: snap.exists() ? toIsoString((snap.data() as Record<string, unknown>).createdAt) : nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listBaseTemplatesFromFirestore(
  fallbackYearMonths: string[] = []
): Promise<BaseTemplateDoc[]> {
  const path = 'baseTemplates';
  try {
    const snap = await getDocs(query(collection(db, 'baseTemplates'), limit(100)));
    const list: BaseTemplateDoc[] = [];
    for (const d of snap.docs) {
      const yearMonth = d.id;
      if (!YEAR_MONTH_RE.test(yearMonth)) continue;
      const data = d.data() as Record<string, unknown>;
      const rawStaff = Array.isArray(data.staff) ? (data.staff as StaffScheduleRow[]) : [];
      const cleanStaff = sanitizeStaffRowsForBlueprint(rawStaff, yearMonth);
      if (cleanStaff.length === 0) continue;
      list.push({
        yearMonth,
        staff: cleanStaff,
        ...(typeof data.notes === 'string' && data.notes ? { notes: data.notes } : {}),
        updatedByUid: typeof data.updatedByUid === 'string' ? data.updatedByUid : '',
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      });
    }
    return list.sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const msg = err instanceof Error ? err.message : String(err);
    const isPermDenied =
      code === 'permission-denied' || msg.includes('Missing or insufficient permissions');
    if (isPermDenied && fallbackYearMonths.length > 0) {
      const uniqueYms = Array.from(
        new Set(fallbackYearMonths.filter((ym) => YEAR_MONTH_RE.test(ym)))
      ).sort((a, b) => b.localeCompare(a));
      const fetched = await Promise.all(
        uniqueYms.map(async (ym) => {
          try {
            return await getBaseTemplateFromFirestore(ym);
          } catch {
            return null;
          }
        })
      );
      return fetched
        .filter((item): item is BaseTemplateDoc => item !== null)
        .sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));
    }
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function deleteBaseTemplateFromFirestore(yearMonth: string): Promise<void> {
  if (!YEAR_MONTH_RE.test(yearMonth)) {
    throw new Error('올바르지 않은 연월 형식입니다.');
  }
  const path = `baseTemplates/${yearMonth}`;
  try {
    await deleteDoc(doc(db, 'baseTemplates', yearMonth));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
