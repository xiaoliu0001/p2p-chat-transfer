import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import http from 'http';
import crypto from 'crypto';

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const PORT = process.env.PORT || 3000;

app.use(express.static('public'));

// Personal-use mode: every browser automatically joins this single private room.
// The room id stays only on the server; users never need to type a room code.
const FIXED_ROOM = process.env.PRIVATE_ROOM || 'personal-p2p-room-v2';
const rooms = new Map();

function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function cleanup(ws) {
  const code = ws.roomCode;
  if (!code || !rooms.has(code)) return;

  const peers = rooms
    .get(code)
    .filter(peer => peer !== ws && peer.readyState === WebSocket.OPEN);

  ws.roomCode = null;

  if (peers.length === 0) {
    rooms.delete(code);
    return;
  }

  rooms.set(code, peers);
  peers.forEach(peer => send(peer, { type: 'peer-left' }));
}

function joinPrivateRoom(ws) {
  cleanup(ws);

  const peers = (rooms.get(FIXED_ROOM) || [])
    .filter(peer => peer.readyState === WebSocket.OPEN);

  if (peers.length >= 2) {
    send(ws, {
      type: 'room-full',
      message: '已有两台电脑在线，请先关闭其中一台。'
    });
    return;
  }

  ws.roomCode = FIXED_ROOM;
  peers.push(ws);
  rooms.set(FIXED_ROOM, peers);

  if (peers.length === 1) {
    send(ws, { type: 'waiting-peer' });
  } else {
    send(ws, { type: 'joined-room', initiator: false });
    send(peers[0], { type: 'peer-joined', initiator: true });
  }
}

wss.on('connection', ws => {
  ws.id = crypto.randomUUID();

  ws.on('message', raw => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === 'join-private-room') {
      joinPrivateRoom(ws);
      return;
    }

    if (['offer', 'answer', 'ice'].includes(msg.type)) {
      const peers = rooms.get(ws.roomCode) || [];
      peers
        .filter(peer => peer !== ws && peer.readyState === WebSocket.OPEN)
        .forEach(peer => send(peer, msg));
    }
  });

  ws.on('close', () => cleanup(ws));
  ws.on('error', () => cleanup(ws));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`P2P Chat Transfer running on port ${PORT}`);
});
