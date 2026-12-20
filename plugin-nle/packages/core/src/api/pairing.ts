export function formatPairingCode(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) return "LULU-????";
  if (/^lulu-/i.test(trimmed)) return trimmed.toUpperCase();
  return `LULU-${trimmed.toUpperCase()}`;
}

export function assertHttpUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("A URL de autorização não é válida.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("A URL de autorização precisa ser http ou https.");
  }
  return url.toString();
}
