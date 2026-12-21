import { describe, expect, it } from 'vitest';
import {
  compareSemver,
  pickNewerUpdate,
  validateGithubManifest,
  type AppUpdateManifest,
} from './app-updates.js';

const REPO = 'prasannasenthilrajan74-oss/bangin';
const VALID_SHA = 'a'.repeat(64);

function makeManifest(overrides: Partial<AppUpdateManifest> = {}): AppUpdateManifest {
  return {
    version: '1.0.1',
    downloadUrl: `https://github.com/${REPO}/releases/download/v1.0.1/Bangin-POS-1.0.1-x64-setup.exe`,
    sha256: VALID_SHA,
    signature: 'github-actions-v1.0.1',
    releaseNotes: 'Notes',
    isMandatory: false,
    publishedAt: '2026-12-21T17:30:00.000Z',
    ...overrides,
  };
}

describe('app update auto-discovery helpers', () => {
  it('validates pinned GitHub Release URLs and SHA-256 strictly', () => {
    expect(validateGithubManifest(makeManifest(), REPO)?.version).toBe('1.0.1');
    expect(
      validateGithubManifest(
        makeManifest({ downloadUrl: 'https://evil.example.com/setup.exe' }),
        REPO,
      ),
    ).toBeNull();
    expect(validateGithubManifest(makeManifest({ sha256: 'short-hash' }), REPO)).toBeNull();
    expect(validateGithubManifest(makeManifest({ version: 'not-semver' }), REPO)).toBeNull();
  });

  it('compares semver and picks the newer release between DB and GitHub', () => {
    expect(compareSemver('1.0.1', '1.0.0')).toBeGreaterThan(0);
    expect(compareSemver('1.10.0', '1.2.9')).toBeGreaterThan(0);

    const dbOld = makeManifest({ version: '1.0.0' });
    const ghNew = makeManifest({ version: '1.0.1' });
    expect(pickNewerUpdate(dbOld, ghNew)?.version).toBe('1.0.1');
    expect(pickNewerUpdate(ghNew, dbOld)?.version).toBe('1.0.1');
    expect(pickNewerUpdate(null, ghNew)?.version).toBe('1.0.1');
    expect(pickNewerUpdate(dbOld, null)?.version).toBe('1.0.0');
  });
});
