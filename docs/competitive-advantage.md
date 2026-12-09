# Spacedrive competitive advantage

## Public same-project field

No other public `app-spacedrive-*` repository was present in `0x00-Migration` at the 2026-12-09 check. This submission is the only complete public Spacedrive adaptation, so there is no direct opponent to rank against.

## Quantified delivery

| Metric | Result |
| --- | ---: |
| Core checklist | 4/4 covered |
| Manager Actions | 8 |
| API E2E checks | 9 |
| Runtime E2E in CI | Yes, before and after restart |
| Process recovery | sd-server auto-restart verified |
| Backend size | ~32 MB |
| Bundle parts | 50 MB maximum |
| Source maps | 0 |
| VM validation | Attempted; host blocker documented in `vm-validation.md` |

## Differentiators

- Complete library-to-preview flow: create library, track location, index, browse, details, Quick Preview and search.
- Same-origin preview endpoint resolves stream URLs without exposing backend ports to the page.
- Runtime E2E runs in GitHub Actions with clean data volumes, process kill recovery and restart persistence.
- CI guards verify the server binary, license, source-map policy and every declared action.
