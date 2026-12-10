# Spacedrive for Dopame OS

## Upstream

- URL: https://github.com/spacedriveapp/spacedrive
- Version: commit `8d732054e89a7db61c9bbb2e56bf37273eaa88d3`
- Licence: Apache-2.0, preserved in `LICENSE` and `NOTICE`

## Changes

The upstream runtime is packaged as a shipped Linux x86_64 program. Build-only changes are recorded as reviewable patches:

- `patches/001-minimal-server-workspace.patch` reduces the Cargo workspace to the server, core, crates and xtask needed by `sd-server`, avoiding unrelated desktop/mobile GPUI builds.
- `patches/002-vendored-pdfium.patch` points `pdfium-render` at the pinned upstream fork source instead of fetching it during the build.
- `patches/Dockerfile.dopame` builds `sd-server` with Rust 1.97.1 and the prebuilt Web UI.
- `server.js` starts the local runtime, exposes `/api/dopame/health`, and proxies application traffic.
- `src/runtime.js` reconciles prior `sd-server` processes, extracts the server, clears stale library locks after shutdown, and starts `sd-server` on loopback.
- `src/preview.js` resolves backend stream URLs and exposes them through a same-origin content proxy.
- `src/proxy.js` forwards requests, responses, redirects and streaming bodies.

No upstream runtime feature code is rewritten.

## Services

### Shipped

- Spacedrive `sd-server` `2.0.0-beta.1`: listens on `127.0.0.1`; the gateway reuses the recorded port when available and otherwise selects a free loopback port.
- The server embeds the upstream Web UI and Rust indexing core.

### Installed on site

None. The app runs locally and does not require an external service or account.

Libraries, indexes, thumbnails, configuration and lock state are stored under `ACDE_APP_DATA`.

## Checking the core features

1. **Create a library and add a location**
   - On first start, the server creates `My Library`. Open **Add Storage → Local Folder**, enter a folder path and confirm.
   - Expected: the source appears under **Places** and the walk starts.
2. **Browse files and thumbnails after indexing**
   - Open the source from **Places** and wait for indexing to finish.
   - Expected: files appear with names and sizes; normal PNG files display generated thumbnails.
3. **Open a file and see its details and preview**
   - Select a text or image file, review the inspector, then click **Quick Preview**.
   - Expected: the inspector shows path, size, kind and dates, and the preview renders the file content.
4. **Find a file by search**
   - Press `Ctrl+F`, enter part of a file name and inspect the results.
   - Expected: the result count updates and only matching files are shown.

Full evidence is in `docs/core-acceptance.md` and `docs/images/`. Quantified delivery, CI runtime evidence and the VM attempt are summarized in `docs/competitive-advantage.md`, `docs/adaptation-audit.md` and `docs/vm-validation.md`.

## New features

- **Dopame helper toolbar:** quick access to libraries, locations and indexed search.
- **Runtime status and acceptance pages:** `/__status` shows startup phases, health and recent logs; `/__acceptance` provides the core checklist.
- **Process supervision:** startup stops same-data-directory orphan processes, reuses or avoids ports, restarts unexpected exits with backoff, and reports live backend health.
- **Same-origin preview:** preview metadata returns a stable gateway URL; content is re-resolved against the current backend and streamed with Range support.
- **Manager actions:** runtime status, library listing/creation, folder tracking and file search; RPC errors fail the action.
- **Regression tests:** runtime reconciliation, preview proxying and Manager RPC behavior run in CI alongside the API E2E.

## Manager AI

- **Operable:** the explorer uses named file buttons, a labelled path field, inspector tabs and Quick Preview controls. Some upstream icon-only controls do not expose accessible names.
- **Callable:** `get_status`, `list_libraries`, `create_library`, `add_location`, `search_files`, `list_directory`, `get_file_details` and `preview_file`.

## AI tools

- StepCode was used for code review, packaging, runtime validation and documentation.

## Build

Validated with acdev `1.2.3-ces.7`.

```bash
node scripts/test-proxy.mjs
node --test scripts/test-runtime-process.mjs scripts/test-runtime-lifecycle.mjs scripts/test-preview.mjs scripts/test-actions.mjs scripts/test-bundle.mjs
node scripts/verify-bundle.mjs
acdev check --platform linux
acdev build
node scripts/verify-actions.mjs
bash scripts/ci-runtime.sh
```

Against a running instance and a folder visible to it:

```bash
E2E_PATH=/absolute/path E2E_QUERY=dopame BASE_URL=http://127.0.0.1:3000 node scripts/e2e.mjs
```

The package targets Linux x86_64. P2P and optional HEIF/FFmpeg features are disabled; standard image, text, document and archive indexing remain available.
