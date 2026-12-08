# Reproducing the Spacedrive server bundle

The submitted package contains the built Linux x86_64 server. To rebuild it from the pinned upstream commit:

1. Check out `spacedriveapp/spacedrive` at `8d732054e89a7db61c9bbb2e56bf37273eaa88d3`.
2. Apply `patches/001-minimal-server-workspace.patch` and `patches/002-vendored-pdfium.patch` with `git am`.
3. Copy `patches/Dockerfile.dopame` to the upstream root.
4. Build the Web UI in `apps/web` with `bun install` and `bun run build`.
5. Build the image with `docker build -f Dockerfile.dopame -t spacedrive-server .`.
6. Extract the server from the image and assemble the split bundle with `scripts/assemble-bundle.sh spacedrive-server`.

The patches are build-only: they reduce the workspace to the server crates and avoid an unreliable git fetch for the already-pinned `pdfium-render` fork. Optional HEIF and FFmpeg features remain disabled so the package does not depend on those system libraries.
