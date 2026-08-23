const $ = s => document.querySelector(s);
const setup = $('#setup'), chat = $('#chat'), setupStatus = $('#setupStatus');
const roomCard = $('#roomCard'), roomCodeEl = $('#roomCode'), roomMini = $('#roomMini');
const messages = $('#messages'), peerState = $('#peerState');
const presence = document.querySelector('.presence');
const MAX_FILE = 100 * 1024 * 1024;
const CHUNK = 16 * 1024;

let ws, pc, dc, roomCode = '', pendingFiles = new Map();
let receiving = null;

function wsUrl(){ return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`; }
function connectSignal(){
  return new Promise((resolve,reject)=>{
    ws = new WebSocket(wsUrl());
    ws.onopen = resolve; ws.onerror = reject;
    ws.onmessage = async e => {
      const msg = JSON.parse(e.data);
      if(msg.type==='room-created'){
        roomCode=msg.code; roomCodeEl.textContent=roomCode; roomMini.textContent=roomCode;
        roomCard.classList.remove('hidden'); setupStatus.textContent='等待另一台电脑加入…';
      } else if(msg.type==='joined-room'){
        roomCode=msg.code; roomMini.textContent=roomCode; openChat();
      } else if(msg.type==='peer-joined'){
        openChat(); await startPeer(true);
      } else if(msg.type==='offer'){
        await startPeer(false); await pc.setRemoteDescription(msg.sdp);
        const answer=await pc.createAnswer(); await pc.setLocalDescription(answer);
        signal({type:'answer',sdp:pc.localDescription});
      } else if(msg.type==='answer'){
        await pc.setRemoteDescription(msg.sdp);
      } else if(msg.type==='ice' && msg.candidate){
        try{ await pc.addIceCandidate(msg.candidate); }catch{}
      } else if(msg.type==='peer-left'){
        setOnline(false); addSystem('对方已离线');
      } else if(msg.type==='error') setupStatus.textContent=msg.message;
    };
  });
}
function signal(m){ if(ws?.readyState===1) ws.send(JSON.stringify(m)); }

async function ensureSignal(){ if(!ws || ws.readyState>1) await connectSignal(); }

$('#createBtn').onclick=async()=>{ setupStatus.textContent='正在创建…'; await ensureSignal(); signal({type:'create-room'}); };
$('#joinBtn').onclick=async()=>{
  const code=$('#roomInput').value.replace(/\D/g,'').slice(0,6);
  if(code.length!==6){ setupStatus.textContent='请输入 6 位房间码'; return; }
  setupStatus.textContent='正在加入…'; await ensureSignal(); signal({type:'join-room',code});
};

function openChat(){ setup.classList.add('hidden'); chat.classList.remove('hidden'); setOnline(false); }
function setOnline(v){ peerState.textContent=v?'对方在线':'连接中 / 离线'; presence.classList.toggle('online',v); }

async function startPeer(initiator){
  if(pc) try{pc.close()}catch{}
  pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
  pc.onicecandidate=e=>{ if(e.candidate) signal({type:'ice',candidate:e.candidate}); };
  pc.onconnectionstatechange=()=>{ setOnline(pc.connectionState==='connected'); };
  if(initiator){ dc=pc.createDataChannel('chat'); bindChannel(); const offer=await pc.createOffer(); await pc.setLocalDescription(offer); signal({type:'offer',sdp:pc.localDescription}); }
  else pc.ondatachannel=e=>{ dc=e.channel; bindChannel(); };
}

function bindChannel(){
  dc.binaryType='arraybuffer';
  dc.bufferedAmountLowThreshold=256*1024;
  dc.onopen=()=>{setOnline(true); addSystem('P2P 连接已建立');};
  dc.onclose=()=>setOnline(false);
  dc.onmessage=e=>handleData(e.data);
}
function sendJSON(obj){ if(dc?.readyState==='open') dc.send(JSON.stringify(obj)); }

$('#composer').addEventListener('submit',e=>{e.preventDefault();sendText();});
$('#messageInput').addEventListener('keydown',e=>{ if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendText();} });
function sendText(){ const el=$('#messageInput'), text=el.value.trim(); if(!text)return; if(dc?.readyState!=='open')return addSystem('对方尚未连接'); sendJSON({kind:'text',text}); addText(text,true); el.value=''; }

function addText(text,mine=false){ const d=document.createElement('div'); d.className='msg'+(mine?' mine':''); d.textContent=text; messages.appendChild(d); scrollBottom(); }
function addSystem(text){ const d=document.createElement('div'); d.className='msg'; d.style.alignSelf='center'; d.style.fontSize='12px'; d.style.color='#6b7280'; d.textContent=text; messages.appendChild(d); scrollBottom(); }
function scrollBottom(){ messages.scrollTop=messages.scrollHeight; }

$('#fileInput').addEventListener('change',e=>sendFiles([...e.target.files]));
const drop=$('#dropZone');
['dragenter','dragover'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.add('active')}));
['dragleave','drop'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.remove('active')}));
drop.addEventListener('drop',e=>sendFiles([...e.dataTransfer.files]));
document.addEventListener('paste',e=>{ const files=[...e.clipboardData.files]; if(files.length&& !chat.classList.contains('hidden')) sendFiles(files); });

async function sendFiles(files){
  for(const file of files){
    if(file.size>MAX_FILE){addSystem(`${file.name} 超过 100 MB，未发送`);continue;}
    if(dc?.readyState!=='open'){addSystem('对方尚未连接');return;}
    const id=crypto.randomUUID();
    const card=makeFileCard(file.name,file.size,true,file.type); pendingFiles.set(id,card);
    sendJSON({kind:'file-start',id,name:file.name,size:file.size,type:file.type||'application/octet-stream'});
    let offset=0;
    while(offset<file.size){
      if(dc.bufferedAmount>1024*1024) await new Promise(r=>{dc.onbufferedamountlow=()=>{dc.onbufferedamountlow=null;r();};});
      const buf=await file.slice(offset,offset+CHUNK).arrayBuffer(); dc.send(buf); offset+=buf.byteLength;
      card.progress.value=Math.min(100,Math.round(offset/file.size*100));
    }
    sendJSON({kind:'file-end',id}); card.progress.value=100;
  }
}

function handleData(data){
  if(typeof data==='string'){
    let m; try{m=JSON.parse(data)}catch{return}
    if(m.kind==='text') addText(m.text,false);
    if(m.kind==='file-start'){
      receiving={id:m.id,name:m.name,size:m.size,type:m.type,chunks:[],received:0,card:makeFileCard(m.name,m.size,false,m.type)};
    } else if(m.kind==='file-end'&&receiving?.id===m.id){
      const blob=new Blob(receiving.chunks,{type:receiving.type});
      receiving.card.finish(blob,receiving.name,receiving.type); receiving=null;
    }
  } else if(receiving){
    receiving.chunks.push(data); receiving.received+=data.byteLength;
    receiving.card.progress.value=Math.min(100,Math.round(receiving.received/receiving.size*100));
  }
}

function human(n){ if(n<1024)return`${n} B`; if(n<1048576)return`${(n/1024).toFixed(1)} KB`; return`${(n/1048576).toFixed(1)} MB`; }
function makeFileCard(name,size,mine,type){
  const d=document.createElement('div'); d.className='msg file-card'+(mine?' mine':'');
  const title=document.createElement('strong'); title.textContent=name;
  const info=document.createElement('small'); info.textContent=human(size);
  const progress=document.createElement('progress'); progress.max=100; progress.value=0;
  d.append(title,info,progress); messages.appendChild(d); scrollBottom();
  return {progress,finish(blob,filename,mime){
    progress.remove();
    if(mime?.startsWith('image/')){ const img=document.createElement('img'); img.className='image-preview'; img.src=URL.createObjectURL(blob); d.insertBefore(img,title); }
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=filename; a.textContent='保存文件'; d.appendChild(a); scrollBottom();
  }};
}
