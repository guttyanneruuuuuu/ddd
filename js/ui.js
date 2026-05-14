/* ===== UI flow controller ===== */
const UI = (() => {
  let currentMode = '1v1ai';
  let lastResult = null;
  let inRoomAsHost = false;
  let inRoom = false;

  function show(id){
    document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));
    document.getElementById(id).classList.add('active');
  }

  function init(){
    const canvas = document.getElementById('gameCanvas');
    const overlay = document.getElementById('overlay');
    Game.init(canvas);
    Input.bind(canvas);
    setupOverlay(overlay);
    // restore saved name
    const saved = localStorage.getItem('orbclash_name');
    if (saved) document.getElementById('player-name').value = saved;
    document.getElementById('player-name').addEventListener('change', e=>{
      localStorage.setItem('orbclash_name', e.target.value.trim().slice(0,10));
    });

    document.querySelectorAll('[data-action]').forEach(el=>{
      el.addEventListener('click', async e=>{
        SFX.unlock(); SFX.tap();
        const a = el.dataset.action;
        if (a==='quickplay'){ currentMode='1v1ai'; show('screen-mode'); }
        else if (a==='create-room'){
          await doCreateRoom();
        }
        else if (a==='join-room'){ show('screen-join'); }
        else if (a==='howto'){ show('screen-howto'); }
        else if (a==='back-menu'){
          if (inRoom){ Net.leave(); inRoom=false; inRoomAsHost=false; }
          show('screen-menu');
        }
      });
    });
    document.querySelectorAll('.mode-card').forEach(c=>{
      c.addEventListener('click', ()=>{
        SFX.tap();
        currentMode = c.dataset.mode;
        beginSoloMatch(currentMode);
      });
    });
    document.getElementById('copy-code').addEventListener('click', ()=>{
      const code = document.getElementById('room-code').textContent;
      try { navigator.clipboard?.writeText(code); } catch(e){}
      const btn = document.getElementById('copy-code');
      const orig = btn.textContent;
      btn.textContent = 'コピーしました!';
      setTimeout(()=>btn.textContent=orig, 1200);
    });
    document.getElementById('start-match').addEventListener('click', ()=>{
      if (!inRoomAsHost) return;
      const room = Net.getRoom();
      const count = room.players.length;
      let m = '1v1';
      if (count >= 6) m = '3v3';
      else if (count >= 3) m = 'ffa6';
      currentMode = m;
      Net.startMatch(m);
    });
    document.getElementById('do-join').addEventListener('click', async ()=>{
      const code = document.getElementById('join-code-input').value.trim().toUpperCase();
      if (code.length < 4) return;
      await doJoinRoom(code);
    });
    document.getElementById('pause-btn').addEventListener('click', ()=>{
      // Only allow pause in solo
      if (currentMode==='1v1ai'){
        Game.pause(); show('screen-pause');
      } else {
        // In multiplayer: confirm leave instead of pause
        if (confirm('対戦を抜けてメニューに戻りますか？')){
          Game.stop(); Net.leave(); inRoom=false; inRoomAsHost=false; show('screen-menu');
        }
      }
    });
    document.getElementById('resume-btn').addEventListener('click', ()=>{
      show('screen-game'); Game.resume();
    });
    document.getElementById('quit-btn').addEventListener('click', ()=>{
      Game.stop();
      if (inRoom){ Net.leave(); inRoom=false; inRoomAsHost=false; }
      show('screen-menu');
    });
    document.getElementById('rematch-btn').addEventListener('click', ()=>{
      if (inRoomAsHost){
        Net.startMatch(currentMode);
      } else if (inRoom){
        // wait for host
        alert('ホストが次の試合を開始するのを待っています...');
      } else {
        beginSoloMatch(currentMode);
      }
    });
    document.getElementById('result-menu-btn').addEventListener('click', ()=>{
      if (inRoom){ Net.leave(); inRoom=false; inRoomAsHost=false; }
      show('screen-menu');
    });

    // Net callbacks
    Net.onLobbyChange = (list) => { renderPlayers(list); };
    Net.onStart = (mode, seed, assignments) => {
      currentMode = mode;
      const room = Net.getRoom();
      const humans = assignments.map(a => ({ slot:a.slot, id:a.id, name:a.name }));
      // Fill remaining slots with AI bots up to mode size
      const total = mode==='3v3' || mode==='ffa6' ? 6 : 2;
      // If fewer humans than slots, the remaining slots become AI in solo logic
      const cfg = {
        role: Net.isHost ? 'host' : 'client',
        humans,
        myId: room.myId,
      };
      show('screen-game');
      requestAnimationFrame(()=>{
        window.dispatchEvent(new Event('resize'));
        Game.start(mode, onMatchEnd, cfg);
      });
    };
    Net.onDisconnect = (id) => {
      if (!Net.isHost && id==='host'){
        alert('ホストとの接続が切れました');
        Game.stop(); show('screen-menu');
        inRoom=false; inRoomAsHost=false;
      }
    };

    show('screen-menu');
  }

  function getPlayerName(){
    const v = (document.getElementById('player-name').value || '').trim().slice(0,10);
    return v || ('Player'+Math.floor(Math.random()*99));
  }
  async function doCreateRoom(){
    const btnLabel = document.querySelector('[data-action="create-room"]');
    const orig = btnLabel.textContent;
    btnLabel.textContent = '接続中...';
    try {
      const room = await Net.createRoom(getPlayerName());
      inRoom = true; inRoomAsHost = true;
      renderRoom(room);
      show('screen-room');
    } catch(e){
      alert('ルーム作成に失敗しました: ' + (e.message||e));
    } finally {
      btnLabel.textContent = orig;
    }
  }
  async function doJoinRoom(code){
    const btn = document.getElementById('do-join');
    const orig = btn.textContent; btn.textContent = '接続中...';
    try {
      const room = await Net.joinRoom(code, getPlayerName());
      inRoom = true; inRoomAsHost = false;
      renderRoom(room);
      show('screen-room');
    } catch(e){
      alert('参加に失敗しました: ' + (e.message||e));
    } finally {
      btn.textContent = orig;
    }
  }

  function renderRoom(room){
    document.getElementById('room-code').textContent = room.code || '------';
    renderPlayers(room.players);
    const startBtn = document.getElementById('start-match');
    if (inRoomAsHost){
      startBtn.style.display = 'block';
      startBtn.textContent = 'ゲーム開始';
    } else {
      startBtn.style.display = 'block';
      startBtn.textContent = 'ホストの開始を待機中...';
      startBtn.disabled = true;
    }
    startBtn.disabled = !inRoomAsHost;
  }
  function renderPlayers(list){
    const ul = document.getElementById('players-list');
    ul.innerHTML = '';
    list.forEach(p=>{
      const row = document.createElement('div');
      row.className = 'player-row';
      row.innerHTML = `<span>${escapeHtml(p.name)}</span><span>${p.host?'HOST':''}</span>`;
      ul.appendChild(row);
    });
  }
  function escapeHtml(s){ return (s||'').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

  function beginSoloMatch(mode){
    show('screen-game');
    requestAnimationFrame(()=>{
      window.dispatchEvent(new Event('resize'));
      Game.start(mode, onMatchEnd, null);
    });
  }

  function onMatchEnd(res){
    lastResult = res;
    const titleEl = document.getElementById('result-title');
    titleEl.textContent = res.result==='win'?'VICTORY':(res.result==='lose'?'DEFEAT':'DRAW');
    titleEl.className = 'result-title ' + (res.result==='win'?'win':res.result==='lose'?'lose':'draw');
    document.getElementById('res-self').textContent = res.self;
    document.getElementById('res-enemy').textContent = res.enemy;
    setTimeout(()=>show('screen-result'), 600);
  }

  function updateHud(s){
    document.getElementById('hud-time').textContent = formatTime(s.timeLeft);
    document.getElementById('score-self').textContent = s.selfScore;
    document.getElementById('score-enemy').textContent = s.enemyScore;
    document.getElementById('hp-self').style.width = Math.max(0, (s.hp/s.maxHp)*100) + '%';
    document.getElementById('charge-fill').style.width = Math.round(s.charge*100) + '%';
    if (s.stocks != null){
      const dots = '●'.repeat(Math.max(0,s.stocks)) + '○'.repeat(Math.max(0,3-s.stocks));
      const el = document.getElementById('stocks-self');
      if (el) el.textContent = dots;
    }
    if (s.dashReady != null){
      document.getElementById('dash-ready').classList.toggle('ready', !!s.dashReady);
    }
    if (s.lblSelf) document.getElementById('lbl-self').textContent = s.lblSelf;
    if (s.lblEnemy) document.getElementById('lbl-enemy').textContent = s.lblEnemy;
  }
  function formatTime(t){
    t = Math.max(0,t);
    const m = Math.floor(t/60), s = Math.floor(t%60);
    return `${m}:${String(s).padStart(2,'0')}`;
  }

  // ===== Overlay (aim indicator + tap ring) =====
  let overlayCtx = null, overlayCanvas = null;
  let overlayRaf = 0;
  const tapRings = [];
  function setupOverlay(c){
    overlayCanvas = c;
    overlayCtx = c.getContext('2d');
    function resize(){
      const r = c.getBoundingClientRect();
      c.width  = Math.floor(r.width  * (window.devicePixelRatio||1));
      c.height = Math.floor(r.height * (window.devicePixelRatio||1));
      overlayCtx.setTransform(window.devicePixelRatio||1, 0, 0, window.devicePixelRatio||1, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize);
    // emit tap rings when Input registers a tap
    document.addEventListener('pointerdown', e=>{
      const r = c.getBoundingClientRect();
      tapRings.push({ x:e.clientX-r.left, y:e.clientY-r.top, r:0, life:1, zone: e.clientX-r.left < r.width*0.5 ? 'left':'right' });
    });
    function loop(){
      overlayRaf = requestAnimationFrame(loop);
      const w = overlayCanvas.clientWidth, h = overlayCanvas.clientHeight;
      overlayCtx.clearRect(0,0,w,h);
      // tap rings
      for (let i=tapRings.length-1;i>=0;i--){
        const t = tapRings[i];
        t.r += 1.4; t.life -= 0.04;
        if (t.life <= 0){ tapRings.splice(i,1); continue; }
        overlayCtx.beginPath();
        overlayCtx.arc(t.x, t.y, t.r*8, 0, Math.PI*2);
        overlayCtx.strokeStyle = `rgba(${t.zone==='right'?'255,184,107':'127,198,255'},${t.life*0.6})`;
        overlayCtx.lineWidth = 2;
        overlayCtx.stroke();
      }
      // aim arrow (while charging on right side)
      const aim = Input.getAim();
      if (aim.active && aim.dist > 6){
        const ax = aim.anchorX, ay = aim.anchorY;
        const tx = ax + aim.dx, ty = ay + aim.dy;
        const pwr = aim.power;
        // anchor ring
        overlayCtx.beginPath();
        overlayCtx.arc(ax, ay, 28, 0, Math.PI*2);
        overlayCtx.strokeStyle = 'rgba(255,255,255,0.35)';
        overlayCtx.lineWidth = 2; overlayCtx.stroke();
        overlayCtx.beginPath();
        overlayCtx.arc(ax, ay, 8+pwr*22, 0, Math.PI*2);
        overlayCtx.fillStyle = `rgba(255,184,107,${0.25+pwr*0.5})`;
        overlayCtx.fill();
        // direction line
        overlayCtx.beginPath();
        overlayCtx.moveTo(ax, ay);
        overlayCtx.lineTo(tx, ty);
        overlayCtx.strokeStyle = `rgba(255,184,107,${0.5+pwr*0.5})`;
        overlayCtx.lineWidth = 3 + pwr*4;
        overlayCtx.stroke();
        // arrowhead
        const ang = Math.atan2(aim.dy, aim.dx);
        const headL = 16 + pwr*16;
        overlayCtx.beginPath();
        overlayCtx.moveTo(tx, ty);
        overlayCtx.lineTo(tx - Math.cos(ang-0.4)*headL, ty - Math.sin(ang-0.4)*headL);
        overlayCtx.lineTo(tx - Math.cos(ang+0.4)*headL, ty - Math.sin(ang+0.4)*headL);
        overlayCtx.closePath();
        overlayCtx.fillStyle = `rgba(255,184,107,${0.7+pwr*0.3})`;
        overlayCtx.fill();
      }
      // dim divider hint (subtle vertical line)
      overlayCtx.strokeStyle = 'rgba(255,255,255,0.06)';
      overlayCtx.lineWidth = 1;
      overlayCtx.beginPath();
      overlayCtx.moveTo(w/2, 0); overlayCtx.lineTo(w/2, h);
      overlayCtx.stroke();
    }
    loop();
  }

  function killFeed(text){
    const el = document.getElementById('kill-feed');
    if (!el) return;
    const item = document.createElement('div');
    item.className = 'killfeed-item';
    item.textContent = text;
    el.appendChild(item);
    setTimeout(()=>{ if (item.parentNode) item.parentNode.removeChild(item); }, 3500);
  }
  function bigText(text){
    const el = document.getElementById('big-text');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  return { init, updateHud, show, killFeed, bigText };
})();

window.addEventListener('DOMContentLoaded', ()=>{
  UI.init();
});
