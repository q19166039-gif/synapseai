/**
 * 后台编辑器草稿快照。
 *
 * sessionStorage 在隐私模式或配额耗尽时可能抛错；window.name 在同一标签页的
 * 跨文档导航中仍然保留，作为最后一道兜底。每个副本都带写入时间，读取时取较新
 * 的一份，避免 sessionStorage 的旧值压过降级后的新值。
 */
type DraftMap = Record<string, string>;

interface StoredDraft {
  v: 1;
  seq: number;
  savedAt: number;
  raw: string;
}

function decode(value: string | null): StoredDraft | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<StoredDraft>;
    if (
      parsed &&
      parsed.v === 1 &&
      typeof parsed.seq === "number" &&
      typeof parsed.savedAt === "number" &&
      typeof parsed.raw === "string"
    ) {
      return { v: 1, seq: parsed.seq, savedAt: parsed.savedAt, raw: parsed.raw };
    }
  } catch {
    // 兼容旧版裸字符串：按最早时间处理。
  }
  return { v: 1, seq: 0, savedAt: 0, raw: value };
}

function readWindowMap(): DraftMap {
  try {
    const parsed = JSON.parse(window.name || "{}") as { __synapseDrafts?: DraftMap };
    return parsed.__synapseDrafts && typeof parsed.__synapseDrafts === "object" ? parsed.__synapseDrafts : {};
  } catch {
    return {};
  }
}

function writeWindowMap(map: DraftMap): boolean {
  try {
    window.name = JSON.stringify({ __synapseDrafts: map });
    return true;
  } catch {
    // window.name 不可写时只能退回 sessionStorage。
    return false;
  }
}

export function readDraft(key: string): string | null {
  let session: StoredDraft | null = null;
  try {
    session = decode(window.sessionStorage.getItem(key));
  } catch {
    // 继续尝试 window.name。
  }
  const fallback = decode(readWindowMap()[key] ?? null);
  if (!session) return fallback?.raw ?? null;
  if (!fallback) return session.raw;
  if (session.seq !== fallback.seq) return session.seq > fallback.seq ? session.raw : fallback.raw;
  if (session.savedAt !== fallback.savedAt) return session.savedAt > fallback.savedAt ? session.raw : fallback.raw;
  // 旧格式或同一时刻无法判定时，优先保留兜底副本；正常写入会带递增 seq。
  return fallback.raw;
}

export function writeDraft(key: string, raw: string): boolean {
  let session: StoredDraft | null = null;
  try {
    session = decode(window.sessionStorage.getItem(key));
  } catch {
    // ignore
  }
  const fallback = decode(readWindowMap()[key] ?? null);
  const seq = Math.max(session?.seq ?? 0, fallback?.seq ?? 0) + 1;
  const stored: StoredDraft = { v: 1, seq, savedAt: Date.now(), raw };
  const serialized = JSON.stringify(stored);
  let sessionOk = false;
  try {
    window.sessionStorage.setItem(key, serialized);
    sessionOk = true;
  } catch {
    // 配额/隐私模式失败时由 window.name 兜底。
  }
  const map = readWindowMap();
  map[key] = serialized;
  const fallbackOk = writeWindowMap(map);
  return sessionOk || fallbackOk;
}

export function removeDraft(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // ignore
  }
  const map = readWindowMap();
  if (!(key in map)) return;
  delete map[key];
  writeWindowMap(map);
}
