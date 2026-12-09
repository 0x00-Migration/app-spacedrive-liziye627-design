function shell(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>
  :root{color-scheme:dark}body{margin:0;background:#0b0d12;color:#e7eaf0;font:14px/1.55 system-ui}main{max-width:860px;margin:40px auto;padding:0 20px}h1{font-size:24px;margin:0 0 8px}p{color:#9aa4b2}section{background:#141821;border:1px solid #262d3a;border-radius:14px;padding:20px;margin:16px 0}pre{white-space:pre-wrap;overflow:auto;max-height:420px;background:#0b0d12;border-radius:8px;padding:12px;color:#b8c2d1}a{color:#c7f36b}button{cursor:pointer;background:#c7f36b;color:#101507;border:0;border-radius:8px;padding:10px 14px;font-weight:700;margin-top:12px}li{margin:8px 0}
  </style></head><body><main><h1>${title}</h1><p>Spacedrive on Dopame OS</p>${body}</main></body></html>`;
}

export function statusPage() {
  return shell('Spacedrive runtime status', `<section><button id="refresh">Refresh</button><h2>Startup phases</h2><pre id="phases">Loading…</pre><h2>Health</h2><pre id="health">Loading…</pre><h2>Recent logs</h2><pre id="logs">Loading…</pre></section><p><a href="/">Back to Spacedrive</a> · <a href="/__acceptance">Acceptance checklist</a></p>
  <script>async function refresh(){for(const [id,url] of [['phases','/api/dopame/status'],['health','/api/dopame/health'],['logs','/__logs']]){try{const r=await fetch(url,{cache:'no-store'});document.getElementById(id).textContent=await r.text()}catch(e){document.getElementById(id).textContent=e.message}}}document.getElementById('refresh').onclick=refresh;refresh();setInterval(refresh,2000);</script>`);
}

export function acceptancePage() {
  return shell('Spacedrive acceptance', `<section><h2>Core acceptance</h2><ol>
  <li>Create a library or open the default library.</li>
  <li>Add a folder location and wait for indexing to complete.</li>
  <li>Search for a file and open its details or Quick Preview.</li>
  <li>Restart the app and confirm the library, location and index persist.</li>
  </ol><p>The floating <strong>Dopame</strong> toolbar can create libraries, track folders and search indexed files through Manager AI actions.</p></section>
  <p><a href="/">Back to Spacedrive</a> · <a href="/__status">Runtime status</a></p>`);
}
