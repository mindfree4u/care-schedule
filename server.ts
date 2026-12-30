import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import {
  formatYearMonthLabel,
  generateAutoRotationStaff,
  getDaysInYearMonth,
  normalizeShiftsLength,
  normalizeStaffGroup,
  SEED_DECEMBER_2026,
} from './src/utils/scheduleHelpers.ts';
import type { MonthlySchedule, MonthStatus, MonthSummary, StaffScheduleRow } from './src/types/schedule.ts';

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const SCHEDULE_FILE = path.join(DATA_DIR, 'schedules.json');
const AUTH_FILE = path.join(DATA_DIR, 'admin-auth.json');

if (!SCHEDULE_FILE.startsWith(DATA_DIR + path.sep) || !AUTH_FILE.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Invalid storage path configuration');
}

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

interface ScheduleStore {
  months: Record<string, MonthlySchedule>;
}

interface AdminAuthRecord {
  salt: string;
  hash: string;
  updatedAt: string;
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readStore(): ScheduleStore {
  ensureDataDir();
  if (!fs.existsSync(SCHEDULE_FILE)) {
    const initial: ScheduleStore = {
      months: {
        [SEED_DECEMBER_2026.yearMonth]: SEED_DECEMBER_2026,
      },
    };
    fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  const raw = fs.readFileSync(SCHEDULE_FILE, 'utf8');
  const parsed = JSON.parse(raw) as ScheduleStore;
  if (!parsed || typeof parsed !== 'object' || !parsed.months) {
    return {
      months: {
        [SEED_DECEMBER_2026.yearMonth]: SEED_DECEMBER_2026,
      },
    };
  }
  return parsed;
}

function writeStore(store: ScheduleStore): void {
  ensureDataDir();
  const tmpFile = path.join(DATA_DIR, `schedules.${process.pid}.tmp.json`);
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpFile, SCHEDULE_FILE);
}

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}

function readAuthRecord(): AdminAuthRecord | null {
  ensureDataDir();
  if (!fs.existsSync(AUTH_FILE)) return null;
  try {
    const raw = fs.readFileSync(AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as AdminAuthRecord;
    if (parsed && typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeAuthRecord(record: AdminAuthRecord): void {
  ensureDataDir();
  const tmpFile = path.join(DATA_DIR, `admin-auth.${process.pid}.tmp.json`);
  fs.writeFileSync(tmpFile, JSON.stringify(record, null, 2), 'utf8');
  fs.renameSync(tmpFile, AUTH_FILE);
}

function hashPasscode(passcode: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPasscode(input: string): boolean {
  const envCode = getEnvPasscode();
  if (envCode) {
    const a = crypto.createHash('sha256').update(input).digest();
    const b = crypto.createHash('sha256').update(envCode).digest();
    return crypto.timingSafeEqual(a, b);
  }
  const record = readAuthRecord();
  if (!record) return false;
  const candidate = crypto.scryptSync(input, record.salt, 64);
  const expected = Buffer.from(record.hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function issueToken(): string {
  const payload = {
    role: 'admin',
    iat: Date.now(),
    exp: Date.now() + 1000 * 60 * 60 * 12,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string | undefined): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return false;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return payload.role === 'admin' && typeof payload.exp === 'number' && payload.exp > Date.now();
  } catch {
    return false;
  }
}

function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  return header.slice(7).trim();
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!verifyToken(token)) {
    res.status(401).json({ error: '관리자 인증이 필요합니다.' });
    return;
  }
  next();
}

function sanitizeStaffRows(rawStaff: unknown, daysInMonth: number): StaffScheduleRow[] | null {
  if (!Array.isArray(rawStaff) || rawStaff.length === 0 || rawStaff.length > 200) {
    return null;
  }
  const seenIds = new Set<number>();
  const cleaned: StaffScheduleRow[] = [];

  for (const item of rawStaff) {
    if (!item || typeof item !== 'object') return null;
    const row = item as Record<string, unknown>;
    const id = Number(row.id);
    const name = typeof row.name === 'string' ? row.name.trim() : '';

    if (!Number.isInteger(id) || id < 1 || id > 9999 || seenIds.has(id)) return null;
    if (!name || name.length > 40) return null;
    if (!Array.isArray(row.shifts)) return null;

    const group = normalizeStaffGroup(row.group, id);
    seenIds.add(id);
    const shifts = normalizeShiftsLength(
      row.shifts.map((s) => (typeof s === 'string' ? s.trim().slice(0, 24) : '')),
      daysInMonth
    );
    cleaned.push({ id, name, group, shifts });
  }

  return cleaned.sort((a, b) => a.id - b.id);
}

function toMonthSummary(m: MonthlySchedule): MonthSummary {
  return {
    yearMonth: m.yearMonth,
    title: m.title,
    status: m.status,
    staffCount: m.staff.length,
    daysInMonth: getDaysInYearMonth(m.yearMonth),
    updatedAt: m.updatedAt,
  };
}

async function startServer() {
  const app = express();
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  // Ensure initial store exists on boot
  readStore();

  // Admin auth status
  app.get('/api/admin/status', (req: Request, res: Response) => {
    const envCode = getEnvPasscode();
    const record = readAuthRecord();
    const configured = Boolean(envCode || record);
    const authenticated = verifyToken(extractBearerToken(req));
    res.json({
      configured,
      needsSetup: !configured,
      envManaged: Boolean(envCode),
      authenticated,
    });
  });

  // First-run admin passcode setup (locks automatically once claimed or env set)
  app.post('/api/admin/claim', (req: Request, res: Response) => {
    if (getEnvPasscode() || readAuthRecord()) {
      res.status(409).json({ error: '이미 관리자 비밀번호가 설정되어 있습니다.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 4 || passcode.length > 64) {
      res.status(400).json({ error: '비밀번호는 4자 이상 64자 이하로 입력해주세요.' });
      return;
    }
    const { salt, hash } = hashPasscode(passcode);
    writeAuthRecord({ salt, hash, updatedAt: new Date().toISOString() });
    const token = issueToken();
    res.status(201).json({ token });
  });

  // Admin login
  app.post('/api/admin/login', (req: Request, res: Response) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode) {
      res.status(400).json({ error: '비밀번호를 입력해주세요.' });
      return;
    }
    if (!getEnvPasscode() && !readAuthRecord()) {
      res.status(400).json({ error: '먼저 관리자 비밀번호를 초기 설정해주세요.' });
      return;
    }
    if (!verifyPasscode(passcode)) {
      res.status(401).json({ error: '관리자 비밀번호가 올바르지 않습니다.' });
      return;
    }
    const token = issueToken();
    res.json({ token });
  });

  // Change admin passcode (when not managed via env var)
  app.post('/api/admin/change-passcode', requireAdmin, (req: Request, res: Response) => {
    if (getEnvPasscode()) {
      res.status(400).json({ error: '환경변수(ADMIN_PASSCODE)로 관리 중이므로 여기서 변경할 수 없습니다.' });
      return;
    }
    const currentPasscode = typeof req.body?.currentPasscode === 'string' ? req.body.currentPasscode.trim() : '';
    const newPasscode = typeof req.body?.newPasscode === 'string' ? req.body.newPasscode.trim() : '';
    if (!verifyPasscode(currentPasscode)) {
      res.status(401).json({ error: '현재 비밀번호가 일치하지 않습니다.' });
      return;
    }
    if (newPasscode.length < 4 || newPasscode.length > 64) {
      res.status(400).json({ error: '새 비밀번호는 4자 이상 64자 이하로 입력해주세요.' });
      return;
    }
    const { salt, hash } = hashPasscode(newPasscode);
    writeAuthRecord({ salt, hash, updatedAt: new Date().toISOString() });
    res.json({ ok: true });
  });

  // List available months
  app.get('/api/months', (req: Request, res: Response) => {
    const isAdmin = verifyToken(extractBearerToken(req));
    const store = readStore();
    const list = Object.values(store.months)
      .filter((m) => isAdmin || m.status === 'published')
      .sort((a, b) => b.yearMonth.localeCompare(a.yearMonth))
      .map(toMonthSummary);
    res.json({ months: list });
  });

  // Fetch a single month schedule
  app.get('/api/months/:ym', (req: Request, res: Response) => {
    const ym = String(req.params.ym || '');
    if (!YEAR_MONTH_RE.test(ym)) {
      res.status(400).json({ error: '유효하지 않은 연월 형식입니다. (예: 2026-12)' });
      return;
    }
    const isAdmin = verifyToken(extractBearerToken(req));
    const store = readStore();
    const month = store.months[ym];
    if (!month) {
      res.status(404).json({ error: '해당 월의 근무표가 없습니다.' });
      return;
    }
    if (month.status === 'draft' && !isAdmin) {
      res.status(403).json({ error: '아직 게시되지 않은 작성 중 근무표입니다.' });
      return;
    }
    res.json({ schedule: month });
  });

  // Create a new monthly schedule (admin)
  app.post('/api/months', requireAdmin, (req: Request, res: Response) => {
    const yearMonth = typeof req.body?.yearMonth === 'string' ? req.body.yearMonth.trim() : '';
    if (!YEAR_MONTH_RE.test(yearMonth)) {
      res.status(400).json({ error: '연월 형식이 올바르지 않습니다. (YYYY-MM)' });
      return;
    }

    const store = readStore();
    const overwrite = Boolean(req.body?.overwrite);
    if (store.months[yearMonth] && !overwrite) {
      res.status(409).json({ error: `${formatYearMonthLabel(yearMonth)} 근무표가 이미 존재합니다.` });
      return;
    }

    const daysInMonth = getDaysInYearMonth(yearMonth);
    const mode = req.body?.mode as 'blank' | 'copy' | 'auto' | 'import';
    const sourceYearMonth = typeof req.body?.sourceYearMonth === 'string' ? req.body.sourceYearMonth.trim() : '';
    const titleRaw = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const title = titleRaw ? titleRaw.slice(0, 60) : `${formatYearMonthLabel(yearMonth)} 근무표`;
    const status: MonthStatus = req.body?.status === 'published' ? 'published' : 'draft';
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 200) : '';

    // Determine base roster
    const allMonthKeys = Object.keys(store.months).sort().reverse();
    const sourceSchedule: MonthlySchedule =
      (sourceYearMonth && store.months[sourceYearMonth]) ||
      (allMonthKeys.length > 0 ? store.months[allMonthKeys[0]] : SEED_DECEMBER_2026);

    let staffRows: StaffScheduleRow[];

    if (mode === 'import' && req.body?.staff) {
      const sanitized = sanitizeStaffRows(req.body.staff, daysInMonth);
      if (!sanitized) {
        res.status(400).json({ error: '가져오기 근무표 데이터 형식이 올바르지 않습니다.' });
        return;
      }
      staffRows = sanitized;
    } else if (mode === 'copy') {
      staffRows = sourceSchedule.staff.map((s) => ({
        id: s.id,
        name: s.name,
        group: s.group,
        shifts: normalizeShiftsLength(s.shifts, daysInMonth),
      }));
    } else if (mode === 'auto') {
      staffRows = generateAutoRotationStaff(
        sourceSchedule.staff.map((s) => ({ id: s.id, name: s.name, group: s.group })),
        yearMonth
      );
    } else {
      // 'blank'
      staffRows = sourceSchedule.staff.map((s) => ({
        id: s.id,
        name: s.name,
        group: s.group,
        shifts: new Array<string>(daysInMonth).fill(''),
      }));
    }

    const created: MonthlySchedule = {
      yearMonth,
      title,
      status,
      updatedAt: new Date().toISOString(),
      notes,
      staff: staffRows,
    };

    store.months[yearMonth] = created;
    writeStore(store);
    res.status(201).json({ schedule: created, summary: toMonthSummary(created) });
  });

  // Update a monthly schedule (admin)
  app.put('/api/months/:ym', requireAdmin, (req: Request, res: Response) => {
    const ym = String(req.params.ym || '');
    if (!YEAR_MONTH_RE.test(ym)) {
      res.status(400).json({ error: '유효하지 않은 연월 형식입니다.' });
      return;
    }
    const store = readStore();
    const existing = store.months[ym];
    if (!existing) {
      res.status(404).json({ error: '해당 월의 근무표가 없습니다.' });
      return;
    }

    const daysInMonth = getDaysInYearMonth(ym);
    const sanitizedStaff = sanitizeStaffRows(req.body?.staff, daysInMonth);
    if (!sanitizedStaff) {
      res.status(400).json({ error: '근무자 및 근무 데이터가 올바르지 않습니다.' });
      return;
    }

    const titleRaw = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const status: MonthStatus = req.body?.status === 'published' ? 'published' : 'draft';
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 200) : existing.notes || '';

    const updated: MonthlySchedule = {
      yearMonth: ym,
      title: titleRaw ? titleRaw.slice(0, 60) : existing.title,
      status,
      updatedAt: new Date().toISOString(),
      notes,
      staff: sanitizedStaff,
    };

    store.months[ym] = updated;
    writeStore(store);
    res.json({ schedule: updated, summary: toMonthSummary(updated) });
  });

  // Toggle published/draft status (admin)
  app.patch('/api/months/:ym/status', requireAdmin, (req: Request, res: Response) => {
    const ym = String(req.params.ym || '');
    if (!YEAR_MONTH_RE.test(ym)) {
      res.status(400).json({ error: '유효하지 않은 연월 형식입니다.' });
      return;
    }
    const store = readStore();
    const existing = store.months[ym];
    if (!existing) {
      res.status(404).json({ error: '해당 월의 근무표가 없습니다.' });
      return;
    }
    const status: MonthStatus = req.body?.status === 'published' ? 'published' : 'draft';
    existing.status = status;
    existing.updatedAt = new Date().toISOString();
    writeStore(store);
    res.json({ schedule: existing, summary: toMonthSummary(existing) });
  });

  // Delete a monthly schedule (admin)
  app.delete('/api/months/:ym', requireAdmin, (req: Request, res: Response) => {
    const ym = String(req.params.ym || '');
    if (!YEAR_MONTH_RE.test(ym)) {
      res.status(400).json({ error: '유효하지 않은 연월 형식입니다.' });
      return;
    }
    const store = readStore();
    if (!store.months[ym]) {
      res.status(404).json({ error: '해당 월의 근무표가 없습니다.' });
      return;
    }
    if (Object.keys(store.months).length <= 1) {
      res.status(400).json({ error: '최소 1개 이상의 월별 근무표가 유지되어야 합니다.' });
      return;
    }
    delete store.months[ym];
    writeStore(store);
    res.json({ ok: true });
  });

  const httpServer = http.createServer(app);

  // Mount Vite in development, or serve static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr =
      process.env.DISABLE_HMR === 'true' ||
      Boolean(process.env.K_SERVICE) ||
      (process.env.APP_URL || '').includes('.run.app');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ...(disableHmr ? { ws: false as const } : {}),
      },
      appType: 'spa',
    });

    if (disableHmr) {
      const noWsViteClient = `
const sheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
export function updateStyle(id, content) {
  if (typeof document === 'undefined') return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay {}
`;
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(noWsViteClient);
      });
    }

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Schedule PWA server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
