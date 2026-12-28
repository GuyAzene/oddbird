export const nameError = "Choose a name up to 32 characters. “Guest” is reserved.";

export function displayName(value?: string | null): string {
  if (!value || value.length > 32) return "";
  // Check what other players can see without changing Hebrew marks or joined emoji.
  const visible = value.replace(/[\p{Default_Ignorable_Code_Point}\p{C}\p{M}\u2800]/gu, "").trim();
  return visible && visible.toLowerCase() !== "guest" ? value.trim() : "";
}
