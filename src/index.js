import { DurableObject } from 'cloudflare:workers';

const SIGNAL_TYPES = new Set(['offer', 'answer', 'ice']);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/ws') {
      const upgrade = request.headers.get('Upgrade');
      if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }

      // One named Durable Object = one private two-device room.
      // The user never needs to type a room code.
      const room = env.PRIVATE_ROOM.getByName('personal-room');
      return room.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};

export class PrivateRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('ping', 'pong'),
    );
  }

  async fetch() {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      id: crypto.randomUUID(),
      joined: false,
    });

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  activePeers(except = null) {
    return this.ctx.getWebSockets().filter((ws) => {
      if (ws === except) return false;
      const info = ws.deserializeAttachment();
      return Boolean(info?.joined);
    });
  }

  safeSend(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Connection may have closed between enumeration and send.
    }
  }

  join(ws) {
    const info = ws.deserializeAttachment() || {
      id: crypto.randomUUID(),
      joined: false,
    };

    if (info.joined) return;

    const peers = this.activePeers(ws);
    if (peers.length >= 2) {
      this.safeSend(ws, {
        type: 'room-full',
        message: '已有两台电脑在线，请先关闭其中一台。',
      });
      return;
    }

    info.joined = true;
    ws.serializeAttachment(info);

    if (peers.length === 0) {
      this.safeSend(ws, { type: 'waiting-peer' });
      return;
    }

    // Existing peer becomes the offer initiator, matching the V2 client logic.
    this.safeSend(ws, { type: 'joined-room', initiator: false });
    this.safeSend(peers[0], { type: 'peer-joined', initiator: true });
  }

  relay(ws, message) {
    for (const peer of this.activePeers(ws)) {
      this.safeSend(peer, message);
    }
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string') return;

    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }

    if (message.type === 'join-private-room') {
      this.join(ws);
      return;
    }

    const info = ws.deserializeAttachment();
    if (!info?.joined) return;

    if (SIGNAL_TYPES.has(message.type)) {
      this.relay(ws, message);
    }
  }

  notifyPeerLeft(ws) {
    const info = ws.deserializeAttachment();
    if (!info?.joined) return;

    for (const peer of this.activePeers(ws)) {
      this.safeSend(peer, { type: 'peer-left' });
    }
  }

  async webSocketClose(ws) {
    this.notifyPeerLeft(ws);
  }

  async webSocketError(ws) {
    this.notifyPeerLeft(ws);
  }
}
