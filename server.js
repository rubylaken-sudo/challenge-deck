/**
 * Challenge Deck — realtime sync server
 *
 * One small Node process that:
 *   - serves the control panel  (/)  and the OBS overlay (/overlay)
 *   - holds the single source of truth for which challenges are active
 *   - broadcasts every change to all connected clients over WebSocket
 *
 * Run:   npm install && npm start
 * Then:  open  http://localhost:8080/         (your control panel)
 *        add   http://localhost:8080/overlay  as a Browser Source in OBS
 *
 * Deploy: any host that runs Node and allows WebSockets (Render, Railway,
 *         Fly.io, Glitch, a VPS...). It listens on process.env.PORT.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const PUBLIC = path.join(__dirname, 'public');

// ---- Source of truth -------------------------------------------------------
// Edit this list to change your challenges.
//   active   = live on/off state (managed at runtime)
//   duration = countdown length in SECONDS; 0 = no timer (stays until cleared)
//   endsAt   = timestamp the timer expires (managed at runtime)
let challenges = [
  { id: 1,  tag: 'DROP',  title: 'Choose Next Drop Spot', sub: 'Squad votes and lands at a chosen POI', active: false },
  { id: 2,  tag: 'AIM',   title: 'One Gun Only Challenge', sub: 'Eliminations with a single weapon type', active: false },
  { id: 3,  tag: 'CHAT',  title: "Don't Say Normie", sub: 'Say the word and the challenge is failed', active: false },
  { id: 4,  tag: 'RISK',  title: 'Hot Drop',         sub: 'Land at the busiest named POI every game', active: false },
  { id: 5,  tag: 'STYLE', title: 'Choose My Skin',   sub: 'Chat picks the skin for the next match', active: false },
  { id: 6,  tag: 'BUILD', title: 'Drop all Loot',    sub: 'Drop your entire inventory on command', active: false },
  { id: 7,  tag: 'CHILL', title: 'No Challenges This Match', sub: 'A free match — no challenges allowed', active: false },
  { id: 8,  tag: 'PACE',  title: 'Random Fill Game', sub: 'Queue with random fills for the match', active: false },
  { id: 9,  tag: 'STYLE', title: 'Choose My Sprite', sub: 'Chat picks the sprite for the next match', active: false },
  { id: 10, tag: 'CHAT',  title: 'Voice Changer',    sub: 'Play the match with the voice changer on', active: false },
  { id: 11, tag: 'SQUAD', title: 'Play Games with FRAME', sub: 'Squad up with FRAME for the next games', active: false },
  { id: 12, tag: 'LOOT',  title: 'Choose My Loadout',  sub: 'Chat picks the weapons I run this match', active: false },
  { id: 13, tag: 'STREAM', title: 'Add 1 Extra Hr to the Stream', sub: 'The stream runs one hour longer tonight', active: false },
  { id: 14, tag: 'WILD',  title: 'Custom Challenge',   sub: 'Chat invents the rule — anything goes', active: false },
  { id: 15, tag: 'DUEL',  title: '1v1 Round Against Framekeeper', sub: 'Take on Framekeeper in a 1v1 round', active: false },
  { id: 16, tag: 'CHAT',  title: "Don't Say DAMN",   sub: 'Say the word and the challenge is failed', active: false },
  // ---- GTA VI challenges ----
  { id: 17, game: 'gta', tag: 'RISK',  title: 'Drop Robbed Cash',  sub: 'Drop all the cash you just robbed', active: false },
  { id: 18, game: 'gta', tag: 'RISK',  title: 'Lose Stash',        sub: 'Give up your stash on purpose', active: false },
  { id: 19, game: 'gta', tag: 'MISSION', title: 'Pick the Next Mission', sub: 'Chat picks my next mission as a challenge', active: false },
  { id: 20, game: 'gta', tag: 'STYLE', title: 'Pick My Next Vehicle Type', sub: 'Chat picks the vehicle type I drive next', active: false },
  { id: 21, game: 'gta', tag: 'STYLE', title: 'Pick My Hairstyle', sub: 'Chat picks my hairstyle', active: false },
  { id: 22, game: 'gta', tag: 'WANTED', title: 'Get 5 Stars and Escape', sub: 'Reach a 5 star wanted level, then get away', active: false },
  { id: 23, game: 'gta', tag: 'HEIST', title: 'Rob a Bank / Jewelry Store', sub: 'Pull off a bank or jewelry store robbery', active: false },
  { id: 24, game: 'gta', tag: 'HEIST', title: 'Steal That Car', sub: 'Steal the car chat points out', active: false },
  { id: 25, game: 'gta', tag: 'CASH',  title: 'Make XXX Cash in 30 Minutes', sub: 'Earn the target amount in under 30 minutes', active: false },
];

// Every challenge belongs to a game: 'fortnite' (default) or 'gta'.
// To add a GTA VI challenge, add { ..., game: 'gta' } to the list above.
challenges = challenges.map(c => ({ game: 'fortnite', ...c }));

// Keep every panel (control, edge, overlay) in alphabetical order by title.
challenges.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));

// ---- Static file server ----------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg':  'image/svg+xml',
};

const server = http.createServer((req, res) => {
  let url = req.url.split('?')[0];
  if (url === '/' || url === '') url = '/control.html';
  if (url === '/overlay' || url === '/overlay/') url = '/overlay.html';
  if (url === '/edge' || url === '/edge/') url = '/edge.html';

  const filePath = path.join(PUBLIC, path.normalize(url).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(PUBLIC)) { res.writeHead(403); return res.end('Forbidden'); }

  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
});

// ---- WebSocket sync --------------------------------------------------------
const wss = new WebSocketServer({ server });

function broadcast() {
  const msg = JSON.stringify({ type: 'state', challenges });
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(msg);
  }
}

wss.on('connection', (ws) => {
  // Send current state to whoever just connected (control panel or overlay).
  ws.send(JSON.stringify({ type: 'state', challenges }));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'toggle') {
      challenges = challenges.map(c => c.id === msg.id ? { ...c, active: !c.active } : c);
      broadcast();
    } else if (msg.type === 'clear') {
      challenges = challenges.map(c => ({ ...c, active: false }));
      broadcast();
    }
  });
});

server.listen(PORT, () => {
  console.log(`\n  Challenge Deck running`);
  console.log(`  ├─ Control panel : http://localhost:${PORT}/`);
  console.log(`  ├─ OBS overlay   : http://localhost:${PORT}/overlay`);
  console.log(`  └─ Edge panel    : http://localhost:${PORT}/edge\n`);
});
