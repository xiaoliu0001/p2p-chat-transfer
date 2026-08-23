import express from 'express';
import { WebSocketServer } from 'ws';
import http from 'http';
import crypto from 'crypto';

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const PORT = process.env.PORT || 3000;

app.use(express.static('public'));

const rooms = new Map();

function roomCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function send(ws, payload) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
}

function cleanup(ws) {
  const code = ws.roomCode;
  if (!code || !rooms.has(code)) return;
  const peers = rooms.get(code).filter(p => p !== ws && p.readyState === p.OPEN);
  if (peers.length === 0) rooms.delete(code);
  else {
    rooms.set(code, peers);
    peers.forEach(p => send(p, { type: 'peer-left' }));
  }
}

wss.on('connection', ws => {
  ws.id = crypto.randomUUID();

  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (msg.type === 'create-room') {
      cleanup(ws);
      let code;
      do code = roomCode(); while (rooms.has(code));
      ws.roomCode = code;
      rooms.set(code, [ws]);
      send(ws, { type: 'room-created', code });
      return;
    }

    if (msg.type === 'join-room') {
      cleanup(ws);
      const code = String(msg.code || '').replace(/\D/g, '').slice(0, 6);
      const peers = rooms.get(code) || [];
      if (!/^\d{6}$/.test(code)) return send(ws, { type: 'error', message: '房间码格式错误' });
      if (peers.length === 0) return send(ws, { type: 'error', message: '房间不存在或对方已离线' });
      if (peers.length >= 2) return send(ws, { type: 'error', message: '房间已满' });
      ws.roomCode = code;
      peers.push(ws);
      rooms.set(code, peers);
      send(ws, { type: 'joined-room', code, initiator: false });
      send(peers[0], { type: 'peer-joined', initiator: true });
      return;
    }

    if (['offer','answer','ice'].includes(msg.type)) {
      const peers = rooms.get(ws.roomCode) || [];
      peers.filter(p => p !== ws).forEach(p => send(p, msg));
    }
  });

  ws.on('close', () => cleanup(ws));
  ws.on('error', () => cleanup(ws));
});

server.listen(PORT, () => console.log(`P2P Chat Transfer running on http://localhost:${PORT}`));
