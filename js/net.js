/* ===== Multiplayer Networking via PeerJS (WebRTC + free public broker).
   Architecture: host-authoritative. Host runs the simulation; clients send input,
   receive state snapshots. No backend required — works on GitHub Pages. =====
*/
const Net = (() => {
  let peer = null;
  let isHost = false;
  let roomCode = null;
  let myId = null;
  let conns = [];           // host: array of client connections
  let hostConn = null;      // client: connection to host
  const players = [];       // lobby player list (id,name,host)
  let onLobbyChange = null;
  let onStart = null;
  let onState = null;       // client: receives state snapshots
  let onInput = null;       // host: receives client inputs
  let onDisconnect = null;
  let myName = "Player";

  const PREFIX = "orbclash-"; // namespace peer IDs by room code

  function makeCode(){
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let s = ""; for (let i=0;i<6;i++) s += chars[Math.floor(Math.random()*chars.length)];
    return s;
  }
  function loadPeerJS(){
    return new Promise((resolve, reject) => {
      if (window.Peer) return resolve();
      const s = document.createElement('script');
      s.src = "https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js";
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Failed to load PeerJS"));
      document.head.appendChild(s);
    });
  }

  async function createRoom(name){
    await loadPeerJS();
    myName = name || "Host";
    roomCode = makeCode();
    isHost = true;
    conns = []; hostConn = null;
    players.length = 0;
    players.push({id:"self", name:myName, host:true});

    peer = new Peer(PREFIX + roomCode, {
      debug: 0,
    });
    return new Promise((resolve, reject) => {
      let resolved = false;
      const timeout = setTimeout(() => {
        if (!resolved){ resolved = true; reject(new Error("接続タイムアウト")); }
      }, 8000);
      peer.on('open', id => {
        if (resolved) return;
        resolved = true; clearTimeout(timeout);
        myId = id;
        resolve({code: roomCode, players});
      });
      peer.on('connection', conn => {
        conns.push(conn);
        conn.on('open', () => {
          const playerInfo = {id: conn.peer, name: conn.metadata?.name || ("P"+(players.length+1)), host:false};
          players.push(playerInfo);
          // Send lobby update to all clients
          broadcastLobby();
          onLobbyChange && onLobbyChange(players);
        });
        conn.on('data', data => handleHostData(conn, data));
        conn.on('close', () => {
          const idx = players.findIndex(p=>p.id===conn.peer);
          if (idx>=0) players.splice(idx,1);
          const ci = conns.indexOf(conn); if (ci>=0) conns.splice(ci,1);
          broadcastLobby();
          onLobbyChange && onLobbyChange(players);
          onDisconnect && onDisconnect(conn.peer);
        });
      });
      peer.on('error', err => {
        if (!resolved){ resolved = true; clearTimeout(timeout); reject(err); }
      });
    });
  }

  async function joinRoom(code, name){
    await loadPeerJS();
    myName = name || "Player";
    roomCode = (code||"").toUpperCase();
    isHost = false;
    conns = []; players.length = 0;

    peer = new Peer({ debug: 0 });
    return new Promise((resolve, reject) => {
      let resolved = false;
      const timeout = setTimeout(() => {
        if (!resolved){ resolved = true; reject(new Error("接続タイムアウト")); }
      }, 10000);
      peer.on('open', id => {
        myId = id;
        hostConn = peer.connect(PREFIX + roomCode, { metadata:{name:myName}, reliable:true });
        hostConn.on('open', () => {
          if (resolved) return;
          resolved = true; clearTimeout(timeout);
          resolve({code: roomCode, players});
        });
        hostConn.on('data', data => handleClientData(data));
        hostConn.on('close', () => { onDisconnect && onDisconnect('host'); });
        hostConn.on('error', err => {
          if (!resolved){ resolved = true; clearTimeout(timeout); reject(err); }
        });
      });
      peer.on('error', err => {
        if (!resolved){ resolved = true; clearTimeout(timeout); reject(err); }
      });
    });
  }

  function handleHostData(conn, data){
    if (!data || !data.t) return;
    if (data.t === 'input'){
      onInput && onInput(conn.peer, data.payload);
    }
  }
  function handleClientData(data){
    if (!data || !data.t) return;
    if (data.t === 'lobby'){
      players.length = 0; data.players.forEach(p => players.push(p));
      onLobbyChange && onLobbyChange(players);
    } else if (data.t === 'start'){
      onStart && onStart(data.mode, data.seed, data.assignments);
    } else if (data.t === 'state'){
      onState && onState(data.payload);
    } else if (data.t === 'end'){
      onState && onState({ end: data.payload });
    }
  }
  function broadcastLobby(){
    const payload = { t:'lobby', players: players.map(p=>({id:p.id,name:p.name,host:p.host})) };
    conns.forEach(c => { try{ c.send(payload); }catch(e){} });
  }
  function startMatch(mode){
    if (!isHost) return;
    // Assign slot indices
    const assignments = players.map((p,i)=>({id:p.id, slot:i, name:p.name}));
    const seed = Math.floor(Math.random()*1e9);
    const payload = { t:'start', mode, seed, assignments };
    conns.forEach(c => { try{ c.send(payload); }catch(e){} });
    onStart && onStart(mode, seed, assignments);
  }
  function sendState(payload){
    if (!isHost) return;
    const msg = { t:'state', payload };
    conns.forEach(c => { try{ c.send(msg); }catch(e){} });
  }
  function sendInput(payload){
    if (isHost || !hostConn) return;
    try { hostConn.send({ t:'input', payload }); } catch(e){}
  }
  function leave(){
    try { peer && peer.destroy(); } catch(e){}
    peer = null; conns = []; hostConn = null; roomCode = null; isHost = false;
    players.length = 0;
  }
  function getRoom(){ return { code: roomCode, players, isHost, myId, myName }; }

  return {
    createRoom, joinRoom, leave, getRoom, startMatch,
    sendState, sendInput,
    set onLobbyChange(fn){ onLobbyChange = fn; },
    set onStart(fn){ onStart = fn; },
    set onState(fn){ onState = fn; },
    set onInput(fn){ onInput = fn; },
    set onDisconnect(fn){ onDisconnect = fn; },
    get isHost(){ return isHost; },
  };
})();
