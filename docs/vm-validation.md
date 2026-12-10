# Dopame OS VM validation record

## 2026-12-09 attempt

Attempted with acdev `1.2.3-ces.7` on Windows x64.

### Result

Blocked before boot by host prerequisites; no VM pass was claimed.

### Evidence

- `acdev vm status`: no disk image installed; WHPX available with TCG fallback; guest not running.
- `acdev vm start --headless --audio none --wait 0`: failed because `qemu-system-x86_64.exe` and `qemu-img.exe` were not found together on `PATH` or in the supported Git/MSYS locations.
- Host `C:` free space was about 3.6 GB, insufficient for a safe QEMU install plus the official Dopame OS image and overlay.
- Existing upstream issue [#80](https://github.com/0x00-Community/acdev/issues/80) documents the Windows WHPX/x86-64-v3 limitation; [#81](https://github.com/0x00-Community/acdev/issues/81) documents slow guest fsync during PostgreSQL migrations.

## 2026-12-10 pre-VM hardening

No VM was accessed during this pass. Work was limited to this repository, local Node/acdev checks and the GitHub Actions Docker workflow.

### Completed locally

- Reviewed `src/runtime.js`, `server.js`, `src/preview.js`, `src/toolbar.js` and the runtime E2E scripts.
- Confirmed the bundled server uses SQLite/SeaORM and `.sdlibrary.lock`; `postmaster.pid` and `socket.lock` are absent.
- Added same-data-directory process reconciliation before bundle extraction and lock cleanup.
- Replaced PID-derived ports with recorded-port reuse plus free-loopback-port fallback.
- Added SIGTERM then SIGKILL shutdown, live backend health, native ELF validation and atomic runtime records.
- Added concurrent start/stop coordination, spawn-error rejection and healthy-runtime adoption without duplicate children.
- Changed preview metadata to a stable same-origin content URL and added a streaming content proxy with Range and conditional-validator forwarding.
- Made Manager RPC handlers reject `JsonErr`; strengthened the action declaration/handler/build guard.
- Passed 31/31 runtime, preview, action and bundle regression tests.
- Passed `node scripts/test-proxy.mjs`, `node scripts/verify-bundle.mjs`, `acdev check --platform linux`, `acdev build`, and `node scripts/verify-actions.mjs`.

### Docker/CI coverage

The `Check and build` GitHub Actions workflow runs on Ubuntu and uses a clean Docker volume for runtime E2E. It covers:

1. Clean backend startup and health.
2. Library creation, location tracking and indexed search.
3. Directory browsing, file details, preview metadata and same-origin preview content.
4. SIGKILL of `sd-server` followed by supervisor recovery.
5. Container restart with the same data volume.
6. Re-extraction when the bundled runtime binary is missing.
7. Removal of a planted stale `.sdlibrary.lock`.
8. Persistence assertions after restart.

The same script passed locally on the Windows Docker daemon with 9/9 E2E checks before and after restart. The latest successful GitHub Actions run for `main` is the CI evidence of record.

## Pending real-VM checklist

- [ ] Install the built package on a clean Dopame OS profile and confirm first boot without network access.
- [ ] Confirm the desktop backend socket is created and reached through the expected app socket path.
- [ ] Create a library, track a folder and wait for indexing in the guest.
- [ ] Restart the app/session and confirm library, location, index and thumbnails persist.
- [ ] Kill only the gateway, then only `sd-server`; confirm recovery leaves exactly one process and no stale port/socket/lock.
- [ ] Invoke all eight Manager Actions through the Dopame shell, including an error case that must not return `ok: true`.
- [ ] Verify same-origin text, image, document and video preview, including Range requests where supported.
- [ ] Confirm package update re-extracts the runtime without touching library data.
- [ ] Record guest fsync/indexing performance and any webview-specific console or capability errors.
