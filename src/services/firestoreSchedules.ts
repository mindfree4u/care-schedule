import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  getDaysInYearMonth,
  normalizeShiftsLength,
  SEED_DECEMBER_2026,
  STAFF_GROUPS,
} from '../data/seedDecember2026.ts';
import { db, handleFirestoreError, OperationType } from '../firebase.ts';
import type { MonthlySchedule, MonthStatus, StaffGroup, StaffScheduleRow } from '../types/schedule.ts';

export const BOOTSTRAP_ADMIN_EMAIL = 'mindfree4u2@gmail.com';
const YEAR_MONTH_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

export interface FirestoreMonthDoc extends MonthlySchedule {
  ownerUid: string;
  editorUids: string[];
  createdAt?: string;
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
    const safeGroup: StaffGroup = STAFF_GROUPS.includes(row.group) ? row.group : '노랑조';
    const safeName = (row.name || `근무자${index + 1}`).trim().slice(0, 40) || `근무자${index + 1}`;
    const safeId = Number.isInteger(row.id) && row.id >= 1 && row.id <= 9999 ? row.id : index + 1;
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

export async function grantAdminByUid(
  targetUid: string,
  label: string,
  addedByUid: string
): Promise<void> {
  const cleanUid = targetUid.trim().slice(0, 128);
  const cleanLabel = label.trim().slice(0, 60) || '관리자';
  const path = `admins/${cleanUid}`;
  try {
    await setDoc(doc(db, 'admins', cleanUid), {
      uid: cleanUid,
      label: cleanLabel,
      addedByUid,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}
