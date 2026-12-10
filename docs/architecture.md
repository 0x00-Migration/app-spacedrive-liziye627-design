# Spacedrive Dopame OS architecture

## Runtime layout

The Dopame app is a gateway around the upstream `sd-server` release binary.

- `server.js` starts the local runtime, exposes live `/api/dopame/health`, and proxies application traffic.
- `src/runtime.js` reconciles prior same-data-directory processes, extracts the bundled Linux x86_64 server into `ACDE_APP_DATA`, then starts `sd-server` on a recorded or free loopback port with P2P disabled.
- `src/runtime-process.js` validates runtime records and native binaries, discovers matching Linux processes and terminates them with SIGTERM/SIGKILL.
- `src/runtime-bundle.js` validates extracted ELF binaries and refreshes bundles without touching library data.
- `src/runtime-utils.js` selects loopback ports and probes live backend health.
- `src/preview.js` resolves backend stream URLs and exposes stable same-origin metadata/content endpoints with Range forwarding.
- `src/proxy.js` forwards requests, responses, redirects, and streaming bodies to `sd-server`.
- `assets/spacedrive-bundle.tar.gz.part*` contains the server binary and license files. The binary only requires standard glibc/libm/libgcc runtime libraries provided by Linux x86_64 systems.

## Persistence

Spacedrive stores libraries, indexes, thumbnails, and configuration under `ACDE_APP_DATA`. The data directory is reused across app restarts.

The extracted runtime is tagged with a bundle fingerprint so package updates refresh the server without touching library data. A marker is trusted only when `bin/sd-server` exists. The runtime record stores the child PID and selected port; it is used for port reuse, while `/proc` command lines are the authority for stopping orphaned processes. Request bodies and responses are proxied as streams, cookies are normalized for the local HTTP origin, and shutdown escalates from SIGTERM to SIGKILL when needed.

## Network behavior

The gateway listens only through Dopame's backend socket. `sd-server` binds to loopback and is not exposed to the network. Preview URLs shown to the page are same-origin gateway paths; the backend port is used only inside the gateway and is re-resolved after restart. P2P is disabled because it is outside the core feature checklist.
