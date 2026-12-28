import { displayName } from "./displayName";

export type Recent = { code: string; title: string; progress: number; scanned?: boolean };
function key(field: string, account?: string) {
  return account ? `oddbird.${account}.${field}` : `oddbird.${field}`;
}
function stored(field: "name" | "rooms", account?: string) {
  return (
    localStorage.getItem(key(field, account)) ??
    (account ? null : localStorage.getItem(`multiarrow.${field}`))
  );
}
export function name(account?: { id: string; name: string } | null) {
  return displayName(stored("name", account?.id)) || displayName(account?.name);
}
export function saveName(value: string, account?: string) {
  const chosen = displayName(value);
  if (chosen) localStorage.setItem(key("name", account), chosen);
}
// Never copy a shared device's guest history into a signed-in profile.
export const activeProfile = "oddbird.active";
export function activateProfile(id?: string) {
  const previous = localStorage.getItem(activeProfile);
  if (previous === (id ?? null)) return;
  if (previous) {
    localStorage.removeItem(key("rooms", previous));
    localStorage.removeItem(key("name", previous));
  }
  if (id) localStorage.setItem(activeProfile, id);
  else localStorage.removeItem(activeProfile);
}
export function getRecent(account?: string): Recent[] {
  try {
    const list = JSON.parse(stored("rooms", account) || "[]");
    if (!Array.isArray(list)) return [];
    return list
      .filter((r) => typeof r?.title === "string" && /^[A-Z2-9]{6}$/.test(r.code))
      .slice(0, account ? 6 : 30);
  } catch {
    return [];
  }
}
export function saveRecent(rooms: Recent[], account?: string) {
  if ((account ?? null) !== localStorage.getItem(activeProfile)) return;
  localStorage.setItem(key("rooms", account), JSON.stringify(rooms));
}
export function remember(room: Recent, account?: string) {
  const recent = getRecent(account);
  const previous = recent.find((r) => r.code === room.code);
  saveRecent(
    [{ scanned: false, ...previous, ...room }, ...recent.filter((r) => r.code !== room.code)].slice(
      0,
      account ? 6 : 30,
    ),
    account,
  );
}
