/**
 * 后台编辑器草稿快照。
 *
 * sessionStorage 在隐私模式或配额耗尽时可能抛错；window.name 在同一标签页的
 * 跨文档导航中仍然保留，作为最后一道兜底。只保存字符串快照，不接触 Cookie。
 */
type DraftMap = Record<string, string>;

function readWindowMap(): DraftMap {
  try {
    const parsed = JSON.parse(window.name || "{}") as { __synapseDrafts?: DraftMap };
    return parsed.__synapseDrafts && typeof parsed.__synapseDrafts === "object" ? parsed.__synapseDrafts : {};
  } catch {
    return {};
  }
}

function writeWindowMap(map: DraftMap): void {
  try {
    window.name = JSON.stringify({ __synapseDrafts: map });
  } catch {
    // window.name 不可写时只能退回 sessionStorage。
  }
}

export function readDraft(key: string): string | null {
  try {
    const value = window.sessionStorage.getItem(key);
    if (value) return value;
  } catch {
    // 继续尝试 window.name。
  }
  return readWindowMap()[key] ?? null;
}

export function writeDraft(key: string, raw: string): void {
  try {
    window.sessionStorage.setItem(key, raw);
  } catch {
    // 配额/隐私模式失败时由 window.name 兜底。
  }
  const map = readWindowMap();
  map[key] = raw;
  writeWindowMap(map);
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
