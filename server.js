// Strike 3D — сервер онлайн-матчей (V0.1.1)
// Комнаты, режимы, карты, стрельба, урон, смерть, возрождение, счёт, конец матча.
// Статистика профиля здесь не хранится: онлайн-матч на профиль не влияет.
const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');

const MODES = { duel: { max: 2, limit: 10 }, tdm: { max: 6, limit: 25 } };
const MAPS = { sklad: true, city: true };
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RESPAWN_MS = 3000;
const REMATCH_MS = 8000;
const ROOM_GRACE_MS = 10 * 60 * 1000;

const app = express();
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'Strike_3D.html')));
app.get('/health', (req, res) => res.send('ok'));
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const rooms = new Map();   // код -> { code, host, mode, map, started, tk:{A,B}, players:[...] }
const clients = new Map(); // ws -> { id, room }
let nextId = 1;

const newCode = () => {
  let c;
  do { c = Array.from({ length: 5 }, () => CHARS[(Math.random() * CHARS.length) | 0]).join(''); } while (rooms.has(c));
  return c;
};
const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
const num = (v) => (Number.isFinite(+v) ? +v : 0);
const spawnIdx = (team) => (team === 'A' ? 0 : 3) + Math.floor(Math.random() * 3);

const pub = (r) => ({
  code: r.code, host: r.host, mode: r.mode, map: r.map, started: r.started,
  players: r.players.map((p) => ({ id: p.id, nick: p.nick, team: p.team })),
});
const sendRoom = (r) => r.players.forEach((p) => send(p.ws, { t: 'room', you: p.id, room: pub(r) }));
const scoreAll = (r) => {
  const o = {
    t: 'score', mode: r.mode, limit: MODES[r.mode].limit, tk: r.tk,
    players: r.players.map((p) => ({ id: p.id, nick: p.nick, team: p.team, alive: p.alive, hp: p.hp, k: p.k, d: p.d })),
  };
  r.players.forEach((p) => send(p.ws, o));
};

function endMatch(r, text) {
  if (!r.started) return;
  r.started = false;
  r.players.forEach((p) => { p.alive = true; p.hp = 100; });
  r.players.forEach((p) => send(p.ws, { t: 'end', text, tk: r.tk }));
  sendRoom(r);
  setTimeout(() => {
    const rr = rooms.get(r.code);
    if (rr && !rr.started && rr.players.length === MODES[rr.mode].max) startMatch(rr);
  }, REMATCH_MS);
}

function startMatch(r) {
  r.started = true;
  r.tk = { A: 0, B: 0 };
  r.players.forEach((p) => { p.hp = 100; p.alive = true; p.k = 0; p.d = 0; });
  r.players.forEach((p) => send(p.ws, { t: 'match', mode: r.mode, map: r.map, team: p.team, spawn: spawnIdx(p.team) }));
  scoreAll(r);
  sendRoom(r);
}

function leaveRoom(ws) {
  const c = clients.get(ws);
  if (!c || !c.room) return;
  const r = rooms.get(c.room);
  c.room = null;
  if (!r) return;
  r.players = r.players.filter((p) => p.id !== c.id);
  if (r.players.length === 0) {
    r.emptyTimer = setTimeout(() => { const rr = rooms.get(r.code); if (rr && rr.players.length === 0) rooms.delete(r.code); }, ROOM_GRACE_MS);
    return;
  }
  if (r.host === c.id) r.host = r.players[0].id;
  if (r.started && r.players.length < MODES[r.mode].max) endMatch(r, 'Игрок вышел. Матч окончен.');
  else { sendRoom(r); if (r.started) scoreAll(r); }
}

function addPlayer(ws, r, nick) {
  const c = clients.get(ws);
  if (r.emptyTimer) { clearTimeout(r.emptyTimer); r.emptyTimer = null; }
  const a = r.players.filter((p) => p.team === 'A').length;
  const b = r.players.length - a;
  r.players.push({ id: c.id, nick: String(nick || 'Игрок').slice(0, 16), team: a <= b ? 'A' : 'B', ws, hp: 100, alive: true, k: 0, d: 0 });
  c.room = r.code;
  sendRoom(r);
  if (!r.started && r.players.length === MODES[r.mode].max) startMatch(r);
}

wss.on('connection', (ws) => {
  const id = 'p' + nextId++;
  clients.set(ws, { id, room: null });

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    const c = clients.get(ws);
    const r = c.room ? rooms.get(c.room) : null;

    if (m.t === 'create') {
      leaveRoom(ws);
      const mode = MODES[m.mode] ? m.mode : 'duel';
      const map = MAPS[m.map] ? m.map : 'sklad';
      const room = { code: newCode(), host: c.id, mode, map, started: false, tk: { A: 0, B: 0 }, players: [] };
      rooms.set(room.code, room);
      addPlayer(ws, room, m.nick);

    } else if (m.t === 'join') {
      const room = rooms.get(String(m.code || '').toUpperCase());
      if (!room) return send(ws, { t: 'err', msg: 'Комната не найдена' });
      if (room.started) return send(ws, { t: 'err', msg: 'Матч уже идёт' });
      if (room.players.length >= MODES[room.mode].max) return send(ws, { t: 'err', msg: 'Комната заполнена' });
      leaveRoom(ws);
      addPlayer(ws, room, m.nick);

    } else if (m.t === 'set') {
      if (!r || r.host !== c.id || r.started) return;
      if (MODES[m.mode]) r.mode = m.mode;
      if (MAPS[m.map]) r.map = m.map;
      if (r.players.length > MODES[r.mode].max) return send(ws, { t: 'err', msg: 'В комнате больше игроков, чем в этом режиме' });
      sendRoom(r);

    } else if (m.t === 'chat') {
      if (!r) return;
      const me = r.players.find((p) => p.id === c.id);
      const text = String(m.text || '').slice(0, 120);
      if (!me || !text) return;
      const scope = m.scope === 'team' ? 'team' : 'all';
      const msg = { t: 'chat', from: me.nick, scope, text, team: me.team };
      r.players.forEach((p) => { if (scope === 'all' || p.team === me.team) send(p.ws, msg); });

    } else if (m.t === 'pos') {
      if (!r) return;
      const me = r.players.find((p) => p.id === c.id);
      if (!me) return;
      const o = { t: 'pos', id: c.id, nick: me.nick, team: me.team, x: num(m.x), y: num(m.y), z: num(m.z), yaw: num(m.yaw) };
      r.players.forEach((p) => { if (p.id !== c.id) send(p.ws, o); });

    } else if (m.t === 'hit') {
      if (!r || !r.started) return;
      const me = r.players.find((p) => p.id === c.id);
      const tg = r.players.find((p) => p.id === m.target);
      if (!me || !tg || !me.alive || !tg.alive || tg.id === me.id || tg.team === me.team) return;
      let dmg = Math.max(0, Math.min(120, num(m.dmg)));
      if (m.head) dmg = Math.round(dmg * 1.5);
      tg.hp = Math.max(0, tg.hp - dmg);
      if (tg.hp > 0) { send(tg.ws, { t: 'hurt', hp: tg.hp, by: me.nick }); return; }
      tg.alive = false; tg.d++; me.k++; r.tk[me.team]++;
      r.players.forEach((p) => send(p.ws, { t: 'kill', by: me.nick, victim: tg.nick, head: !!m.head, team: me.team }));
      send(tg.ws, { t: 'hurt', hp: 0, by: me.nick });
      scoreAll(r);
      const win = r.mode === 'duel' ? me.k >= MODES[r.mode].limit : r.tk[me.team] >= MODES[r.mode].limit;
      if (win) {
        endMatch(r, r.mode === 'duel' ? me.nick + ' побеждает' : 'Команда ' + me.team + ' побеждает');
        return;
      }
      const tid = tg.id;
      setTimeout(() => {
        const rr = rooms.get(r.code);
        if (!rr || !rr.started) return;
        const t = rr.players.find((p) => p.id === tid);
        if (!t) return;
        t.alive = true; t.hp = 100;
        send(t.ws, { t: 'respawn', spawn: spawnIdx(t.team) });
        scoreAll(rr);
      }, RESPAWN_MS);

    } else if (m.t === 'start') {
      if (!r || r.host !== c.id || r.started || r.players.length < 1) return;
      startMatch(r);

    } else if (m.t === 'leave') {
      leaveRoom(ws);
    }
  });

  ws.on('close', () => { leaveRoom(ws); clients.delete(ws); });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Strike 3D сервер запущен, порт ' + PORT));
