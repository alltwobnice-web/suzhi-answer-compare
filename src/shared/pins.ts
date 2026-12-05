// Values the app trusts without reading them from disk. Changing the backend or the Python runtime means updating
// these on purpose: scripts/make-backend-lock.mjs writes a backend lock and prints its SHA-256; setup:backend
// (scripts/vendor-backend.mjs) reads backendLockFile and backendLockSha256 from here; fetch-python.mjs writes the
// Python lock.
export const PINS = {
  backendVersion: '0.7.17-x6.18',
  parserVersion: '0.3.2',
  graphSchema: 'hkg-graph/2.1',
  /** release label: the frozen B1 (backend main/tag b1 a338b00, runtime ddd1bba, frozen 2026-10-09) */
  freeze: 'B1',
  /** the release's manifest: B1's freeze manifest (task2-skill/out/b1-freeze-20261009-01/B1_freeze.json) */
  freezeSha256: '6bb0496d548b4a38ceddded2f7e08ba83b637f876e991e8d09f6508891ed11db',
  zipSha256: 'b8774f31fed5d2f1e0b4eb8e81ad44cbdca87934f9ee080749ad263283b2506a',
  /** the lock, relative to the competition folder (the parent of kg-studio) */
  backendLockFile: '竞赛计划/GUI_EXE_backend_B1_candidate_2026-10-10_01.lock.json',
  backendLockSha256: '93ecf9cb5dd7fa44f1989c47d8027b8db9b82c40615b97c20cbf0c62d70ee87e',
  pythonVersion: '3.13.15',
  /** resources/python.lock.json as written by scripts/fetch-python.mjs */
  pythonLockSha256: '7ff3ab9d557b339e855e66882efde8d5d7f4f72e6791ca94db5aaac28ddcb9ab'
} as const
