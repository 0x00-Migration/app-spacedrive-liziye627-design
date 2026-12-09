# Dopame OS VM validation record

Attempted on 2026-12-09 with acdev `1.2.3-ces.7` on Windows x64.

## Result

Blocked before boot by host prerequisites; no VM pass is claimed.

## Evidence

- `acdev vm status`: no disk image installed; WHPX available with TCG fallback; guest not running.
- `acdev vm start --headless --audio none --wait 0`: failed because `qemu-system-x86_64.exe` and `qemu-img.exe` were not found together on `PATH` or in the supported Git/MSYS locations.
- Host `C:` free space was about 3.6 GB, insufficient for a safe QEMU install plus the official Dopame OS image and overlay.
- Existing upstream issue [#80](https://github.com/0x00-Community/acdev/issues/80) documents the Windows WHPX/x86-64-v3 limitation; [#81](https://github.com/0x00-Community/acdev/issues/81) documents slow guest fsync during PostgreSQL migrations.

## Substitute evidence

The packaged Linux backend is started in a clean Docker volume by GitHub Actions, then health, core E2E, process recovery and restart persistence are checked. See the latest successful `Runtime E2E` step and `.acde/evidence/runtime-e2e.log` in the repository Actions artifacts.
