/**
 * Versão nova do app Android. O APK sai sempre na mesma pré-release (android-teste),
 * então a versão vem do texto dela, escrito por .github/workflows/android.yml.
 */
import { store } from "./storage";

const RELEASE_API = "https://api.github.com/repos/xGanne/CustomMaker/releases/tags/android-teste";
const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;

/** "APK assinado, versão 1.0.16, do commit..." -> "1.0.16"; null se não houver. */
export function publishedVersion(notes: unknown): string | null {
  return /versão (\d+(?:\.\d+)+)/.exec(String(notes ?? ""))?.[1] ?? null;
}

/** `candidate` é mais nova que `current`? ("1.0.10" é mais nova que "1.0.9") */
export function isNewer(candidate: string, current: string): boolean {
  const [a, b] = [candidate, current].map((version) => version.split(".").map(Number));
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference > 0;
  }
  return false;
}

/** Versão publicada, se for mais nova que `current`. Pergunta ao GitHub no máximo a cada 12 horas. */
export async function newerVersion(current: string): Promise<string | null> {
  const known = store.get<{ checkedAt?: number; version?: string } | null>("update", null);
  let latest = known?.version ?? null;
  const age = Date.now() - (known?.checkedAt ?? 0);
  if (!(age >= 0 && age < CHECK_INTERVAL_MS)) { // relógio acertado para trás também consulta de novo
    const response = await fetch(RELEASE_API, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    latest = publishedVersion(((await response.json()) as { body?: string }).body);
    store.set("update", { checkedAt: Date.now(), version: latest ?? undefined });
  }
  return latest && isNewer(latest, current) ? latest : null;
}
