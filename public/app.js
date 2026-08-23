const $ = selector => document.querySelector(selector);
const messages = $('#messages');
const peerState = $('#peerState');
const presence = document.querySelector('.presence');
const fileInput = $('#fileInput');
const messageInput = $('#messageInput');
const composer = $('#composer');
const drop = $('#dropZone');

const MAX_FILE = 100 * 1024 * 1024;
const CHUNK = 16 * 1024;
const RECONNECT_DELAY = 2000;

let ws = null;
let pc = null;
let dc = null;
let reconnectTimer = null;
let receiving = null;
let wasOnline = false;

function wsUrl() {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

function setStatus(text, online = false) {
  peerState.textContent = text;
  presence.classList.toggle('online', online);
}

function closePeer() {
  if (dc) {
    try { dc.close(); } catch {}
    dc = null;
  }
  if (pc) {
    try { pc.close(); } catch {}
    pc = null;
  }
  wasOnline = false;
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  setStatus('服务器断开，正在重连…', false);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectSignal();
  }, RECONNECT_DELAY);
}

function connectSignal() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  setStatus('正在连接服务器…', false);
  ws = new WebSocket(wsUrl());

  ws.onopen = () => {
    setStatus('等待另一台电脑上线…', false);
    signal({ type: 'join-private-room' });
  };

  ws.onmessage = async event => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }

    if (msg.type === 'waiting-peer') {
      closePeer();
      setStatus('等待另一台电脑上线…', false);
      return;
    }

    if (msg.type === 'joined-room') {
      setStatus('正在与另一台电脑建立 P2P 连接…', false);
      return;
    }

    if (msg.type === 'peer-joined') {
      setStatus('正在与另一台电脑建立 P2P 连接…', false);
      await startPeer(true);
      return;
    }

    if (msg.type === 'offer') {
      await startPeer(false);
      await pc.setRemoteDescription(msg.sdp);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      signal({ type: 'answer', sdp: pc.localDescription });
      return;
    }

    if (msg.type === 'answer') {
      if (pc) await pc.setRemoteDescription(msg.sdp);
      return;
    }

    if (msg.type === 'ice' && msg.candidate) {
      try {
        if (pc) await pc.addIceCandidate(msg.candidate);
      } catch {}
      return;
    }

    if (msg.type === 'peer-left') {
      const hadPeer = wasOnline;
      closePeer();
      setStatus('对方离线', false);
      if (hadPeer) addSystem('对方已离线');
      return;
    }

    if (msg.type === 'room-full') {
      closePeer();
      setStatus('已有两台电脑在线', false);
      addSystem(msg.message || '已有两台电脑在线');
    }
  };

  ws.onclose = () => {
    closePeer();
    scheduleReconnect();
  };

  ws.onerror = () => {
    // onclose will perform the reconnect.
  };
}

function signal(message) {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

async function startPeer(initiator) {
  closePeer();

  pc = new RTCPeerConnection({
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ]
  });

  pc.onicecandidate = event => {
    if (event.candidate) {
      signal({ type: 'ice', candidate: event.candidate });
    }
  };

  pc.onconnectionstatechange = () => {
    if (!pc) return;
    if (pc.connectionState === 'connected') {
      setStatus('对方在线', true);
    } else if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) {
      setStatus('连接中 / 对方离线', false);
    }
  };

  if (initiator) {
    dc = pc.createDataChannel('chat');
    bindChannel();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    signal({ type: 'offer', sdp: pc.localDescription });
  } else {
    pc.ondatachannel = event => {
      dc = event.channel;
      bindChannel();
    };
  }
}

function bindChannel() {
  dc.binaryType = 'arraybuffer';
  dc.bufferedAmountLowThreshold = 256 * 1024;

  dc.onopen = () => {
    wasOnline = true;
    setStatus('对方在线', true);
    addSystem('P2P 连接已建立');
  };

  dc.onclose = () => {
    wasOnline = false;
    setStatus('连接中 / 对方离线', false);
  };

  dc.onmessage = event => handleData(event.data);
}

function sendJSON(obj) {
  if (dc?.readyState === 'open') {
    dc.send(JSON.stringify(obj));
  }
}

composer.addEventListener('submit', event => {
  event.preventDefault();
  sendText();
});

messageInput.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendText();
  }
});

function sendText() {
  const text = messageInput.value.trim();
  if (!text) return;
  if (dc?.readyState !== 'open') {
    addSystem('对方尚未在线');
    return;
  }
  sendJSON({ kind: 'text', text });
  addText(text, true);
  messageInput.value = '';
}

function addText(text, mine = false) {
  const div = document.createElement('div');
  div.className = `msg${mine ? ' mine' : ''}`;
  div.textContent = text;
  messages.appendChild(div);
  scrollBottom();
}

function addSystem(text) {
  const div = document.createElement('div');
  div.className = 'msg system-msg';
  div.textContent = text;
  messages.appendChild(div);
  scrollBottom();
}

function scrollBottom() {
  messages.scrollTop = messages.scrollHeight;
}

fileInput.addEventListener('change', event => {
  sendFiles([...event.target.files]);
  event.target.value = '';
});

['dragenter', 'dragover'].forEach(type => {
  drop.addEventListener(type, event => {
    event.preventDefault();
    drop.classList.add('active');
  });
});

['dragleave', 'drop'].forEach(type => {
  drop.addEventListener(type, event => {
    event.preventDefault();
    drop.classList.remove('active');
  });
});

drop.addEventListener('drop', event => {
  sendFiles([...event.dataTransfer.files]);
});

document.addEventListener('paste', event => {
  const files = [...event.clipboardData.files];
  if (files.length) sendFiles(files);
});

async function waitForBuffer() {
  if (!dc || dc.bufferedAmount <= 1024 * 1024) return;

  await new Promise(resolve => {
    const channel = dc;
    const onLow = () => {
      channel.removeEventListener('bufferedamountlow', onLow);
      resolve();
    };
    channel.addEventListener('bufferedamountlow', onLow);
  });
}

async function sendFiles(files) {
  for (const file of files) {
    if (file.size > MAX_FILE) {
      addSystem(`${file.name} 超过 100 MB，未发送`);
      continue;
    }

    if (dc?.readyState !== 'open') {
      addSystem('对方尚未在线');
      return;
    }

    const id = crypto.randomUUID();
    const card = makeFileCard(file.name, file.size, true, file.type);

    sendJSON({
      kind: 'file-start',
      id,
      name: file.name,
      size: file.size,
      type: file.type || 'application/octet-stream'
    });

    let offset = 0;
    while (offset < file.size) {
      if (dc?.readyState !== 'open') {
        addSystem(`${file.name} 发送中断`);
        return;
      }

      await waitForBuffer();
      const buffer = await file.slice(offset, offset + CHUNK).arrayBuffer();
      dc.send(buffer);
      offset += buffer.byteLength;
      card.progress.value = Math.min(100, Math.round(offset / file.size * 100));
    }

    sendJSON({ kind: 'file-end', id });
    card.progress.value = 100;
  }
}

function handleData(data) {
  if (typeof data === 'string') {
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }

    if (msg.kind === 'text') {
      addText(msg.text, false);
      return;
    }

    if (msg.kind === 'file-start') {
      receiving = {
        id: msg.id,
        name: msg.name,
        size: msg.size,
        type: msg.type,
        chunks: [],
        received: 0,
        card: makeFileCard(msg.name, msg.size, false, msg.type)
      };
      return;
    }

    if (msg.kind === 'file-end' && receiving?.id === msg.id) {
      const blob = new Blob(receiving.chunks, { type: receiving.type });
      receiving.card.finish(blob, receiving.name, receiving.type);
      receiving = null;
    }
    return;
  }

  if (receiving) {
    receiving.chunks.push(data);
    receiving.received += data.byteLength;
    receiving.card.progress.value = Math.min(
      100,
      Math.round(receiving.received / receiving.size * 100)
    );
  }
}

function human(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

function makeFileCard(name, size, mine, type) {
  const div = document.createElement('div');
  div.className = `msg file-card${mine ? ' mine' : ''}`;

  const title = document.createElement('strong');
  title.textContent = name;

  const info = document.createElement('small');
  info.textContent = human(size);

  const progress = document.createElement('progress');
  progress.max = 100;
  progress.value = 0;

  div.append(title, info, progress);
  messages.appendChild(div);
  scrollBottom();

  return {
    progress,
    finish(blob, filename, mime) {
      progress.remove();

      if (mime?.startsWith('image/')) {
        const image = document.createElement('img');
        image.className = 'image-preview';
        image.src = URL.createObjectURL(blob);
        image.alt = filename;
        div.insertBefore(image, title);
      }

      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = filename;
      link.textContent = '保存文件';
      div.appendChild(link);
      scrollBottom();
    }
  };
}

addSystem('已启用私人自动连接：等待另一台电脑上线');
connectSignal();
