# Spacedrive Dopame OS architecture

## Runtime layout

The Dopame app is a gateway around the upstream `sd-server` release binary.

- `server.js` starts the local runtime, exposes `/api/dopame/health`, and proxies application traffic.
- `src/runtime.js` extracts the bundled Linux x86_64 server into `ACDE_APP_DATA`, then starts `sd-server` on a loopback port with P2P disabled.
- `src/proxy.js` forwards requests, responses, redirects, and streaming bodies to `sd-server`.
- `assets/spacedrive-bundle.tar.gz.part*` contains the server binary and license files. The binary only requires standard glibc/libm/libgcc runtime libraries provided by Linux x86_64 systems.

## Persistence

Spacedrive stores libraries, indexes, thumbnails, and configuration under `ACDE_APP_DATA`. The data directory is reused across app restarts.

The extracted runtime is tagged with a bundle fingerprint so package updates refresh the server without touching library data. Request bodies and responses are proxied as streams, cookies are normalized for the local HTTP origin, and shutdown waits for `sd-server` to exit.

## Network behavior

The gateway listens only through Dopame's backend socket. `sd-server` binds to loopback and is not exposed to the network. P2P is disabled because it is outside the core feature checklist.
