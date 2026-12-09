# Spacedrive core acceptance

Date: 2026-12-07  
Runtime: Linux x86_64, acdev 1.2.3-ces.7 contract level 1
Upstream: `spacedriveapp/spacedrive@8d732054e89a7db61c9bbb2e56bf37273eaa88d3`

## Library and source

1. Started the bundled `sd-server` with a fresh `ACDE_APP_DATA`.
2. Confirmed the server created the default `My Library`.
3. Added `/tmp/spacedrive-files` as a local folder source.
4. Confirmed the source walk indexed `hello.txt`, `notes.md` and `pixel.png`.
5. Added a 100×100 PNG and confirmed a thumbnail was generated and displayed.

## Browse, preview and search

1. Opened the source from the Places sidebar.
2. Confirmed all indexed files were listed with sizes.
3. Selected `hello.txt`, opened Quick Preview and confirmed the text content.
4. Selected `pixel.png`, opened Quick Preview and confirmed the image rendered.
5. Opened search with Ctrl+F, searched `hello`, and confirmed the result count became 1 with only `hello.txt` shown.

## Persistence

1. Restarted the backend with the same `ACDE_APP_DATA`.
2. Confirmed `My Library` loaded automatically.
3. Confirmed the `spacedrive-files` source and all indexed files were still present.

## Evidence

- Search result: `docs/images/spacedrive-search.png`
- Thumbnail and inspector: `docs/images/spacedrive-thumbnail.png`
- Health endpoint returned `ready: true`.

## Automated acceptance

- `/api/dopame/status` reports bundle extraction, server preparation and startup phases with timing.
- `/__status` and `/__acceptance` are served by the backend.
- `scripts/e2e.mjs` passed 9/9 checks before and after restart: readiness, phases, pages, logs, library persistence, location tracking, indexed search, directory browsing, file details and Quick Preview.
- Killing the Spacedrive server caused the supervisor to replace it; health stayed ready and the new process accepted requests.

## Known limitations

- The migration build disables optional HEIF and FFmpeg features to keep the server self-contained; standard image, text, document and archive indexing remain available.
- P2P is disabled because it is outside the core feature checklist.
- A 1×1 PNG did not produce a hot thumbnail, while a normal 100×100 PNG did; Quick Preview still worked for the 1×1 image.
