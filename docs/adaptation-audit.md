# Spacedrive adaptation audit

Updated: 2026-12-10. Scope: pre-VM hardening. No Dopame OS VM was accessed for this audit.

## Evidence levels

- **Local Windows checks passed:** `node scripts/test-proxy.mjs`, 31 runtime/preview/action/bundle regression tests, `node scripts/verify-bundle.mjs`, `acdev check --platform linux`, `acdev build`, and `node scripts/verify-actions.mjs`.
- **Local Docker passed:** `bash scripts/ci-runtime.sh` completed 9/9 E2E checks before and after restart, including SIGKILL recovery, missing-binary re-extraction and stale-lock cleanup.
- **Docker/CI gate:** `.github/workflows/check.yml` runs the same checks on Ubuntu, then starts the packaged backend in a clean Docker volume for runtime E2E. The latest `Check and build` run for `main` is the authoritative CI result.
- **Real VM:** pending. Docker/CI does not replace Dopame OS host integration, socket delivery, or Manager action dispatch inside the desktop shell.

## Audit

| Dimension | Result | Evidence | Remaining VM check |
| --- | --- | --- | --- |
| Clean install | CI-gated | Runtime E2E starts with a fresh Docker volume and `ACDE_APP_DATA=/data`. | Boot from a fresh Dopame OS app data directory. |
| Core checklist | CI-gated | Library creation, location tracking, indexed search, directory listing, file details and Quick Preview run before and after restart. | Repeat through the desktop UI. |
| Restart persistence | CI-gated | The same Docker volume is reused after a container restart; library, location and index assertions run again. | Confirm app/session restart preserves library, location and index. |
| Process recovery | Local + CI-gated | Unit tests cover process matching/termination, live health, concurrent start/stop, spawn failures and healthy-runtime adoption; CI kills `sd-server` with SIGKILL and waits for the supervisor. | Kill the gateway and child in the VM; confirm no orphan remains. |
| Stale PID/socket/port | Hardened | Startup scans Linux `/proc` for `sd-server --data-dir <same-dir>`, stops matches before extraction, reuses the recorded port when free, otherwise selects a free loopback port in an independent Node process so acdev socket patching cannot corrupt the probe. | Confirm `/proc`, signals and loopback binding behave in the guest. |
| Stale library locks | Hardened | `.sdlibrary.lock` files are removed only after matching runtime processes are stopped; CI plants a stale lock before restart. | Confirm recovery from an unclean VM shutdown. |
| Bundle/data separation | Hardened | Bundle identity hashes asset bytes; the marker also stores the extracted binary SHA256 and is trusted only after ELF validation and hash comparison. Runtime records are replaced atomically; CI removes the extracted binary before restart and expects re-extraction without touching library data. | Confirm package update over an existing profile. |
| Manager Actions | Local + CI-gated | Eight declarations must match toolbar registrations and built handlers; RPC `JsonErr` now fails the action instead of returning `ok: true`. | Invoke all actions through the Dopame Manager shell. |
| Same-origin preview | Local + CI-gated | Preview metadata returns `/__spacedrive/preview/content?path=...`; the gateway resolves the current backend stream URL, proxies bytes and forwards Range plus conditional validators. E2E fetches both metadata and content. | Verify image/video/document preview and Range behavior in the webview. |
| Accessibility | Pass with upstream limits | Explorer uses named file buttons and path fields; some upstream icon-only controls remain. | Desktop/webview keyboard and screen-reader pass. |
| Offline runtime | CI-gated | `sd-server` and Web UI are bundled; P2P is disabled and no runtime install is required. | Confirm no network dependency during first boot. |
| Security | Pass with sandbox assumption | Auth is disabled only on loopback; the backend port is not exposed by the gateway; no credentials are committed. | Confirm desktop capability roots and socket isolation. |
| Bundle integrity | Local + CI-gated | `scripts/verify-bundle.mjs` checks the server binary, license, 50 MB part limit and absence of source maps. | None beyond installing the built package in the VM. |

## PostgreSQL stale-lock assessment

The bundled `sd-server` contains SQLite/SeaORM/sqlx strings and `SQLite format 3`; it does **not** contain `postmaster.pid` or `socket.lock` markers. Spacedrive therefore does not run the embedded PostgreSQL scenario reported by Cal.diy, and this change does not delete PostgreSQL state.

The analogous Spacedrive risk is an orphan `sd-server` retaining library files while `.sdlibrary.lock` is deleted underneath it. The fix addresses that ordering directly: stop same-data-directory processes first, then remove stale library locks. SQLite `-wal`/`-shm` files are left to SQLite recovery.

## Residual risks

- Linux x86_64 only; optional HEIF/FFmpeg features remain disabled.
- Cross-process concurrent gateway startups against the same `ACDE_APP_DATA` are not serialized; in-process concurrent starts/stops and sequential crash/restart are covered.
- Real Dopame OS socket delivery, Manager dispatch, webview media behavior and guest fsync performance remain VM-only checks.
- Local Docker Runtime E2E passed on the Windows Docker daemon; GitHub Actions repeats the same scenario on Ubuntu for the CI evidence of record.
