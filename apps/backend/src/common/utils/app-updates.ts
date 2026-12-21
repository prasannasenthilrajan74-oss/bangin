import { getEnv } from '../../config/env.js';

export interface AppUpdateManifest {
  version: string;
  downloadUrl: string;
  sha256: string;
  signature: string;
  releaseNotes: string;
  isMandatory: boolean;
  publishedAt: string | Date;
}

const POSITIVE_CACHE_TTL_MS = 5 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 15 * 1000;
let cachedRelease: { repo: string; fetchedAt: number; value: AppUpdateManifest | null } | null =
  null;

export function parseSemver(version: string): [number, number, number] | null {
  const cleaned = version.trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(cleaned);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

export function validateGithubManifest(raw: unknown, repo: string): AppUpdateManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const version = typeof obj.version === 'string' ? obj.version.trim().replace(/^v/i, '') : '';
  const downloadUrl = typeof obj.downloadUrl === 'string' ? obj.downloadUrl.trim() : '';
  const sha256 = typeof obj.sha256 === 'string' ? obj.sha256.trim().toLowerCase() : '';
  const signature = typeof obj.signature === 'string' ? obj.signature.trim() : '';
  const releaseNotes = typeof obj.releaseNotes === 'string' ? obj.releaseNotes : '';
  const isMandatory = Boolean(obj.isMandatory);
  const publishedAt =
    typeof obj.publishedAt === 'string' && obj.publishedAt.trim()
      ? obj.publishedAt.trim()
      : new Date().toISOString();

  if (!parseSemver(version)) return null;
  if (!/^[a-f0-9]{64}$/.test(sha256)) return null;

  const expectedPrefix = `https://github.com/${repo}/releases/download/`;
  if (!downloadUrl.startsWith(expectedPrefix)) return null;

  return {
    version,
    downloadUrl,
    sha256,
    signature: signature || `github-release-v${version}`,
    releaseNotes,
    isMandatory,
    publishedAt,
  };
}

export async function fetchGithubLatestManifest(repo: string): Promise<AppUpdateManifest | null> {
  const cleanRepo = repo.trim();
  if (!cleanRepo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanRepo)) {
    return null;
  }

  const now = Date.now();
  const ttl = cachedRelease?.value ? POSITIVE_CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS;
  if (cachedRelease && cachedRelease.repo === cleanRepo && now - cachedRelease.fetchedAt < ttl) {
    return cachedRelease.value;
  }

  try {
    const res = await fetch(
      `https://github.com/${cleanRepo}/releases/latest/download/latest.json`,
      {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!res.ok) {
      cachedRelease = { repo: cleanRepo, fetchedAt: now, value: null };
      return null;
    }
    const json = (await res.json()) as unknown;
    const valid = validateGithubManifest(json, cleanRepo);
    cachedRelease = { repo: cleanRepo, fetchedAt: now, value: valid };
    return valid;
  } catch {
    cachedRelease = { repo: cleanRepo, fetchedAt: now, value: null };
    return null;
  }
}

export function pickNewerUpdate(
  dbLatest: AppUpdateManifest | null,
  ghLatest: AppUpdateManifest | null,
): AppUpdateManifest | null {
  if (!dbLatest) return ghLatest;
  if (!ghLatest) return dbLatest;
  return compareSemver(ghLatest.version, dbLatest.version) > 0 ? ghLatest : dbLatest;
}

export async function resolveLatestAppUpdate(
  dbLatest: AppUpdateManifest | null,
): Promise<AppUpdateManifest | null> {
  const env = getEnv();
  if (env.NODE_ENV === 'test' || !env.GITHUB_RELEASES_REPO) {
    return dbLatest;
  }
  const ghLatest = await fetchGithubLatestManifest(env.GITHUB_RELEASES_REPO);
  return pickNewerUpdate(dbLatest, ghLatest);
}
