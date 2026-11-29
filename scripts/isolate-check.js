// Runs inside the app container (piped to `node -`): can it open connections to this computer, the local network
// and the internet? ./launch.sh isolate-check (and launch.cmd) pass the places to try as "label=host:port";
// GATEWAY stands for the container network's gateway, which is this computer as the container sees it.
const net = require('net');
const fs = require('fs');

function gateway() {
  try {
    for (const line of fs.readFileSync('/proc/net/route', 'utf8').split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f[1] === '00000000' && f[2] && f[2] !== '00000000') return [3, 2, 1, 0].map(i => parseInt(f[2].substr(i * 2, 2), 16)).join('.');
    }
  } catch { /* not Linux in here */ }
  return null;
}

function tryOpen(host, port) {
  return new Promise(resolve => {
    const s = net.connect({ host, port, timeout: 2500 });
    const done = ok => { s.destroy(); resolve(ok); };
    s.on('connect', () => done(true));
    s.on('timeout', () => done(false));
    s.on('error', () => done(false));
  });
}

(async () => {
  const gw = gateway();
  const targets = process.argv.slice(2).map(a => {
    const [label, where] = a.split('=');
    const [host, port] = where.replace('GATEWAY', gw ?? '').split(':');
    return { label, host, port: Number(port) };
  }).filter(t => t.host && t.port);
  const results = await Promise.all(targets.map(async t => ({ ...t, open: await tryOpen(t.host, t.port) })));
  for (const r of results) console.log(`${r.open ? 'OPEN   ' : 'blocked'}  ${r.label}  ${r.host}:${r.port}`);
  const leaks = results.filter(r => r.open && !r.label.startsWith('internet'));
  const internet = results.some(r => r.open && r.label.startsWith('internet'));
  console.log('');
  if (leaks.length) {
    console.log(`Not isolated: the app can reach ${leaks.length} place(s) on this computer or the local network.`);
    process.exit(1);
  }
  console.log(internet ? 'Isolated: the app reaches the internet, and nothing on this computer or the local network.'
    : 'Nothing local is reachable, but the internet isn\'t either (GIF search and sign-in providers need it).');
})();
