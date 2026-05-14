/* ===== UI flow controller ===== */
const UI = (() => {
  let currentMode = null;
  let lastResult = null;

  function show(id){
    document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));
    document.getElementById(id).classList.add('active');
  }

  function init(){
    // Initialize game once canvas is in DOM (regardless of which screen visible).
    const canvas = document.getElementById('gameCanvas');
    Game.init(canvas);
    Input.bind(canvas);

    // Menu actions
    document.querySelectorAll('[data-action]').forEach(el=>{
      el.addEventListener('click', e=>{
        SFX.unlock(); SFX.tap();
        const a = el.dataset.action;
        if (a==='quickplay'){ currentMode='1v1ai'; show('screen-mode'); }
        else if (a==='create-room'){ Net.createRoom(); renderRoom(); show('screen-room'); }
        else if (a==='join-room'){ show('screen-join'); }
        else if (a==='howto'){ show('screen-howto'); }
        else if (a==='back-menu'){ show('screen-menu'); }
      });
    });
    // Mode cards
    document.querySelectorAll('.mode-card').forEach(c=>{
      c.addEventListener('click', ()=>{
        SFX.tap();
        currentMode = c.dataset.mode;
        beginMatch(currentMode);
      });
    });
    // Room buttons
    document.getElementById('copy-code').addEventListener('click', ()=>{
      const code = document.getElementById('room-code').textContent;
      navigator.clipboard?.writeText(code).then(()=>{});
    });
    document.getElementById('start-match').addEventListener('click', ()=>{
      // In PDCA1 networking isn't real; default to 1v1ai
      const room = Net.getRoom();
      const m = room.players.length >= 6 ? '3v3' : (room.players.length>=2 ? '1v1' : '1v1ai');
      currentMode = m;
      beginMatch(m);
    });
    document.getElementById('do-join').addEventListener('click', ()=>{
      const code = document.getElementById('join-code-input').value.trim();
      if (code.length>=4){ Net.joinRoom(code); renderRoom(); show('screen-room'); }
    });
    // Pause
    document.getElementById('pause-btn').addEventListener('click', ()=>{
      Game.pause(); show('screen-pause');
    });
    document.getElementById('resume-btn').addEventListener('click', ()=>{
      show('screen-game'); Game.resume();
    });
    document.getElementById('quit-btn').addEventListener('click', ()=>{
      Game.stop(); show('screen-menu');
    });
    // Result
    document.getElementById('rematch-btn').addEventListener('click', ()=>{
      beginMatch(currentMode);
    });
    document.getElementById('result-menu-btn').addEventListener('click', ()=>{
      show('screen-menu');
    });

    show('screen-menu');
  }

  function renderRoom(){
    const room = Net.getRoom();
    document.getElementById('room-code').textContent = room.code || '------';
    const list = document.getElementById('players-list');
    list.innerHTML = '';
    room.players.forEach(p=>{
      const row = document.createElement('div');
      row.className = 'player-row';
      row.innerHTML = `<span>${p.name}</span><span>${p.host?'HOST':''}</span>`;
      list.appendChild(row);
    });
  }

  function beginMatch(mode){
    show('screen-game');
    // ensure canvas resizes correctly now that it's visible
    requestAnimationFrame(()=>{
      window.dispatchEvent(new Event('resize'));
      Game.start(mode, onMatchEnd);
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
  }
  function formatTime(t){
    t = Math.max(0,t);
    const m = Math.floor(t/60), s = Math.floor(t%60);
    return `${m}:${String(s).padStart(2,'0')}`;
  }

  return { init, updateHud, show };
})();

window.addEventListener('DOMContentLoaded', ()=>{
  UI.init();
});
