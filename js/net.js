/* ===== Networking stub (PDCA1: local + AI only).
   Real WebRTC/Firebase will be wired in PDCA2.
   For now provides a fake room-code interface so menu flows work. ===== */
const Net = (() => {
  let roomCode = null;
  let isHost = false;
  const players = [];

  function makeCode(){
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let s = ""; for (let i=0;i<6;i++) s += chars[Math.floor(Math.random()*chars.length)];
    return s;
  }
  function createRoom(){
    roomCode = makeCode();
    isHost = true;
    players.length = 0;
    players.push({id:"self", name:"You", host:true});
    return { code: roomCode, players };
  }
  function joinRoom(code){
    roomCode = (code||"").toUpperCase();
    isHost = false;
    players.length = 0;
    players.push({id:"host", name:"Host", host:true});
    players.push({id:"self", name:"You", host:false});
    return { code: roomCode, players };
  }
  function leave(){ roomCode=null; isHost=false; players.length=0; }
  function getRoom(){ return { code: roomCode, players, isHost }; }
  return { createRoom, joinRoom, leave, getRoom };
})();
