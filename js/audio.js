/* ===== Tiny WebAudio SFX (no external assets) ===== */
const SFX = (() => {
  let ctx = null;
  function ensure(){
    if (!ctx){
      try { ctx = new (window.AudioContext||window.webkitAudioContext)(); } catch(e){}
    }
    if (ctx && ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function blip(freq=440, dur=0.08, type='sine', vol=0.25){
    const c = ensure(); if (!c) return;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, c.currentTime);
    g.gain.setValueAtTime(vol, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
    o.connect(g).connect(c.destination);
    o.start(); o.stop(c.currentTime + dur);
  }
  function shoot(power=1){ blip(280+power*220, 0.12, 'square', 0.18); }
  function hit(){ blip(180, 0.16, 'sawtooth', 0.22); blip(90, 0.18, 'sine', 0.18); }
  function dash(){ blip(660, 0.07, 'triangle', 0.18); }
  function tap(){ blip(880, 0.04, 'sine', 0.10); }
  function win(){ [523,659,784,1046].forEach((f,i)=>setTimeout(()=>blip(f,0.18,'triangle',0.22),i*120)); }
  function lose(){ [392,330,262].forEach((f,i)=>setTimeout(()=>blip(f,0.22,'sine',0.2),i*150)); }
  function fall(){ blip(140, 0.5, 'sawtooth', 0.25); }
  function unlock(){ ensure(); }
  return { shoot, hit, dash, tap, win, lose, fall, unlock };
})();
