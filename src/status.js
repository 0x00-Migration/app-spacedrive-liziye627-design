const startedAt = Date.now();
let current = null;
let ready = false;
const phases = [];

export function beginPhase(name) {
  if (current) endPhase();
  current = { name, startedAt: Date.now() };
}

export function endPhase() {
  if (!current) return;
  phases.push({ ...current, endedAt: Date.now(), durationMs: Date.now() - current.startedAt });
  current = null;
}

export function markReady() {
  endPhase();
  ready = true;
}

export function markNotReady() {
  endPhase();
  ready = false;
}

export function getStartupStatus() {
  return {
    ready,
    phase: current?.name || (ready ? 'ready' : 'starting'),
    elapsedMs: Date.now() - startedAt,
    phases: [
      ...phases,
      ...(current ? [{ ...current, durationMs: Date.now() - current.startedAt, active: true }] : []),
    ],
  };
}
