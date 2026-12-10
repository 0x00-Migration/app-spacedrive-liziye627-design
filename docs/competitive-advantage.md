# Spacedrive competitive advantage

## Public same-project field

No other public `app-spacedrive-*` repository was present in `0x00-Migration` at the 2026-12-09 check. This submission is the only complete public Spacedrive adaptation, so there is no direct opponent to rank against.

## Quantified delivery

| Metric | Result | Evidence level |
| --- | ---: | --- |
| Core checklist | 4/4 covered | Local + Docker/CI gate |
| Manager Actions | 8 | Local guard + CI build; VM dispatch pending |
| Runtime/preview/action/bundle regression tests | 31/31 | Local and CI unit step |
| API E2E checks | 9 per run, before and after restart | Docker/CI gate |
| Runtime E2E | Clean volume, crash recovery, restart persistence | Local Docker + CI gate |
| Stale runtime process cleanup | Same-data-directory `/proc` reconciliation | Local unit + VM pending |
| Port handling | Recorded-port reuse with free-port fallback | Local unit + VM pending |
| Same-origin preview | Metadata plus streaming content proxy with Range | Local unit + Docker/CI gate |
| Backend size | ~32 MB | Bundle verification |
| Bundle parts | 50 MB maximum | Bundle verification |
| Source maps | 0 | Bundle verification |
| VM validation | Attempted; host blocker documented; not claimed | `vm-validation.md` |

## Differentiators

- Complete library-to-preview flow: create library, track location, index, browse, details, Quick Preview and search.
- Stable same-origin preview URLs: the page never receives the loopback backend port, and content is re-resolved against the current runtime after restart.
- Restart hardening derived from the actual bundled storage engine: Spacedrive uses SQLite and `.sdlibrary.lock`, not PostgreSQL `postmaster.pid`/socket locks. The adapter stops same-data-directory processes before clearing stale library locks.
- Runtime E2E passes locally in Docker and runs in GitHub Actions with clean data volumes, SIGKILL recovery, missing-binary re-extraction, planted stale-lock cleanup and restart persistence.
- Manager actions fail loudly on RPC `JsonErr`, and CI verifies declarations, toolbar registrations and built handlers stay in sync.
- Runtime records are atomic, native binaries are validated before reuse, and concurrent starts/stops share one lifecycle result.
- CI guards verify the server binary, license, source-map policy and every declared action.

## Evidence boundary

Local Windows checks prove JavaScript behavior, Linux packaging contracts and bundle integrity. Local Docker and the GitHub Actions Linux Docker job prove the packaged backend in a clean container. Neither proves Dopame OS desktop-shell integration; those items remain explicitly pending in `docs/vm-validation.md`.
