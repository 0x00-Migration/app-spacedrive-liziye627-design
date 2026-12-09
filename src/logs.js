const entries = [];
const maxEntries = 600;

export function appendLog(source, chunk) {
  const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    entries.push({ at: new Date().toISOString(), source, line });
    if (entries.length > maxEntries) entries.splice(0, entries.length - maxEntries);
  }
}

export function logsText(limit = 300) {
  return entries.slice(-Math.min(Math.max(limit, 1), maxEntries)).map((entry) => `${entry.at} [${entry.source}] ${entry.line}`).join('\n');
}
