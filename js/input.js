/* ===== Touch / Pointer input manager ===== */
const Input = (() => {
  const state = {
    pointers: new Map(), // id -> {x,y,startX,startY,startT,zone,moved}
    // gestures
    moveTarget: null,     // {x,y} world target (set on tap-left)
    aim: { active:false, dx:0, dy:0, dist:0, power:0, startT:0 },
    dashRequested: false,
    lastTapT: 0,
    lastTapX: 0, lastTapY: 0,
    canvas: null,
    width: 1, height: 1,
  };

  function bind(canvas){
    state.canvas = canvas;
    const opts = { passive:false };
    canvas.addEventListener('pointerdown', onDown, opts);
    canvas.addEventListener('pointermove', onMove, opts);
    canvas.addEventListener('pointerup',   onUp,   opts);
    canvas.addEventListener('pointercancel', onUp, opts);
    canvas.addEventListener('contextmenu', e=>e.preventDefault());
    resize();
    window.addEventListener('resize', resize);
  }
  function unbind(canvas){
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
  }
  function resize(){
    if (!state.canvas) return;
    const r = state.canvas.getBoundingClientRect();
    state.width = r.width; state.height = r.height;
  }
  function zoneOf(x){ return x < state.width*0.5 ? 'left' : 'right'; }

  function onDown(e){
    e.preventDefault();
    const x = e.clientX, y = e.clientY;
    const id = e.pointerId;
    const zone = zoneOf(x);
    state.pointers.set(id, {x,y,startX:x,startY:y,startT:performance.now(),zone,moved:false});

    if (zone === 'right'){
      state.aim.active = true;
      state.aim.dx = 0; state.aim.dy = 0; state.aim.dist = 0;
      state.aim.startT = performance.now();
      state.aim.power = 0;
      state.aim.anchorX = x; state.aim.anchorY = y;
    }
  }
  function onMove(e){
    const p = state.pointers.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    const x = e.clientX, y = e.clientY;
    const dx = x - p.startX, dy = y - p.startY;
    if (Math.hypot(dx,dy) > 8) p.moved = true;
    p.x = x; p.y = y;

    if (p.zone === 'right' && state.aim.active){
      state.aim.dx = x - state.aim.anchorX;
      state.aim.dy = y - state.aim.anchorY;
      const d = Math.hypot(state.aim.dx, state.aim.dy);
      state.aim.dist = d;
      const maxR = Math.min(state.width, state.height) * 0.22;
      state.aim.power = Math.min(1, d / maxR);
    }
  }
  function onUp(e){
    const p = state.pointers.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    const dt = performance.now() - p.startT;
    const x = e.clientX, y = e.clientY;

    if (p.zone === 'left'){
      // Tap → move target. If not moved much and short, it's a tap.
      if (!p.moved && dt < 300){
        // Double-tap dash
        const now = performance.now();
        if (now - state.lastTapT < 280 && Math.hypot(x-state.lastTapX, y-state.lastTapY) < 60){
          state.dashRequested = true;
        }
        state.lastTapT = now; state.lastTapX = x; state.lastTapY = y;
        state.moveTarget = { sx:x, sy:y };
      } else if (p.moved) {
        // Drag on left → continuous move target = current
        state.moveTarget = { sx:x, sy:y };
      }
    } else {
      // Right release → fire if power enough
      if (state.aim.power > 0.18){
        state.fireRequested = {
          dx: state.aim.dx, dy: state.aim.dy,
          power: state.aim.power
        };
      }
      state.aim.active = false;
      state.aim.power = 0; state.aim.dist = 0; state.aim.dx=0; state.aim.dy=0;
    }
    state.pointers.delete(e.pointerId);
  }

  // Per-frame consumption helpers
  function consumeMoveTarget(){ const t = state.moveTarget; state.moveTarget = null; return t; }
  function consumeFire(){ const f = state.fireRequested; state.fireRequested = null; return f; }
  function consumeDash(){ const d = state.dashRequested; state.dashRequested = false; return d; }
  function getCharge(){ return state.aim.active ? state.aim.power : 0; }
  function getAim(){ return state.aim; }

  return { bind, unbind, resize,
    consumeMoveTarget, consumeFire, consumeDash,
    getCharge, getAim, state };
})();
