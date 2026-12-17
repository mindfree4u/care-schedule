import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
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

