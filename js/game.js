/* ===== Orb Clash — 3D arena game core (Three.js) =====
   Mechanic:
   - Players are spheres on a circular floating arena.
   - Tap-left moves your orb toward that screen point (projected to ground).
   - Right-drag charges an aim arrow; release fires a homing-less plasma orb.
   - Hits deal damage + heavy knockback. Fall off → lose a stock.
   - First to 3 KOs or most HP at 2:00 wins.
*/
const Game = (() => {
  let renderer, scene, camera;
  let arenaMesh, arenaRadius = 11.5;
  let players = [];   // Player objects
  let bullets = [];
  let particles = [];
  let local = null;   // local player
  let mode = '1v1ai';
  let teams = false;
  let running = false, paused = false;
  let lastT = 0, matchTime = 120, timeLeft = 120;
  let onEnd = null;
  let clock = null;
  let groundPlane = null; // for raycast
  let raycaster = null;
  let canvas = null;
  let cameraTarget = new THREE.Vector3();
  let cameraOffset = new THREE.Vector3(0, 16, 12);
  let shakeAmount = 0;
  // Networking
  let netRole = 'solo'; // 'solo' | 'host' | 'client'
  let netCfg = null;
  let pendingRemoteInputs = new Map(); // peerId -> latest input
  let stateAccum = 0;
  const STATE_HZ = 15;

  // ----- Setup -----
  function init(c){
    canvas = c;
    renderer = new THREE.WebGLRenderer({ canvas, antialias:true, powerPreference:'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1b2447);
    scene.fog = new THREE.Fog(0x1b2447, 30, 80);

    camera = new THREE.PerspectiveCamera(55, 16/9, 0.1, 200);
    camera.position.set(0, 16, 12);
    camera.lookAt(0,0,0);

    // Lights
    const hemi = new THREE.HemisphereLight(0xfff1d0, 0x2d3a6b, 0.7);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffe4b8, 1.0);
    dir.position.set(10,20,8);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024,1024);
    dir.shadow.camera.near = 1; dir.shadow.camera.far = 60;
    const s = 20;
    dir.shadow.camera.left = -s; dir.shadow.camera.right = s;
    dir.shadow.camera.top = s;   dir.shadow.camera.bottom = -s;
    scene.add(dir);

    // Arena
    buildArena();

    // Skybox-ish: large sphere with gradient
    const skyGeo = new THREE.SphereGeometry(80, 32, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { topColor:{value:new THREE.Color(0x2d3a6b)}, botColor:{value:new THREE.Color(0x1b2447)}},
      vertexShader:`varying vec3 vWorld; void main(){ vWorld=(modelMatrix*vec4(position,1.0)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.0); }`,
      fragmentShader:`varying vec3 vWorld; uniform vec3 topColor; uniform vec3 botColor; void main(){ float h=clamp(vWorld.y*0.02+0.5,0.0,1.0); gl_FragColor=vec4(mix(botColor,topColor,h),1.0);}`
    });
    scene.add(new THREE.Mesh(skyGeo, skyMat));

    // Floating particles backdrop (subtle)
    addBackdropParticles();

    raycaster = new THREE.Raycaster();
    groundPlane = new THREE.Plane(new THREE.Vector3(0,1,0), 0);

    clock = new THREE.Clock();
    window.addEventListener('resize', onResize);
    onResize();
  }

  function buildArena(){
    // Disk arena
    const geo = new THREE.CylinderGeometry(arenaRadius, arenaRadius*0.92, 0.8, 64, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xe8e1d0, roughness: 0.85, metalness: 0.05
    });
    arenaMesh = new THREE.Mesh(geo, mat);
    arenaMesh.position.y = -0.4;
    arenaMesh.receiveShadow = true;
    scene.add(arenaMesh);

    // Rim ring
    const ringGeo = new THREE.TorusGeometry(arenaRadius, 0.18, 12, 96);
    const ringMat = new THREE.MeshStandardMaterial({ color: 0xffb86b, roughness:0.4, metalness:0.3 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI/2;
    ring.position.y = 0.05;
    scene.add(ring);

    // Inner ring decoration
    const ring2Geo = new THREE.TorusGeometry(arenaRadius*0.6, 0.05, 8, 64);
    const ring2Mat = new THREE.MeshBasicMaterial({ color: 0x7fc6ff, transparent:true, opacity:0.35 });
    const ring2 = new THREE.Mesh(ring2Geo, ring2Mat);
    ring2.rotation.x = Math.PI/2;
    ring2.position.y = 0.04;
    scene.add(ring2);

    // Center decal
    const centerGeo = new THREE.RingGeometry(0.8, 2.0, 32);
    const centerMat = new THREE.MeshBasicMaterial({ color: 0x7fc6ff, transparent:true, opacity:0.35, side:THREE.DoubleSide });
    const center = new THREE.Mesh(centerGeo, centerMat);
    center.rotation.x = -Math.PI/2; center.position.y = 0.02;
    scene.add(center);

    // Edge danger zone (radial gradient ring near edge)
    const edgeGeo = new THREE.RingGeometry(arenaRadius*0.82, arenaRadius*0.98, 64);
    const edgeMat = new THREE.MeshBasicMaterial({ color: 0xff7a8a, transparent:true, opacity:0.12, side:THREE.DoubleSide });
    const edge = new THREE.Mesh(edgeGeo, edgeMat);
    edge.rotation.x = -Math.PI/2; edge.position.y = 0.025;
    scene.add(edge);
  }

  function addBackdropParticles(){
    const N = 120;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(N*3);
    for (let i=0;i<N;i++){
      pos[i*3]   = (Math.random()-0.5)*100;
      pos[i*3+1] = (Math.random()*30)+3;
      pos[i*3+2] = (Math.random()-0.5)*100;
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color:0xfff1d0, size:0.25, transparent:true, opacity:0.55, depthWrite:false });
    const pts = new THREE.Points(g, m);
    scene.add(pts);
    pts.userData.spinSpeed = 0.02;
    scene.userData.backdrop = pts;
  }

  function onResize(){
    if (!renderer || !canvas) return;
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w/h;
    camera.updateProjectionMatrix();
    if (window.Input) Input.resize();
  }

  // ----- Player -----
  function createPlayer(opts){
    const color = opts.color || 0xffb86b;
    const group = new THREE.Group();
    // Main orb
    const orbGeo = new THREE.IcosahedronGeometry(0.55, 1);
    const orbMat = new THREE.MeshStandardMaterial({
      color, roughness:0.3, metalness:0.4, emissive:color, emissiveIntensity:0.3
    });
    const orb = new THREE.Mesh(orbGeo, orbMat);
    orb.castShadow = true;
    group.add(orb);
    // Outer shell wireframe-ish
    const shellGeo = new THREE.IcosahedronGeometry(0.78, 1);
    const shellMat = new THREE.MeshBasicMaterial({ color, wireframe:true, transparent:true, opacity:0.55 });
    const shell = new THREE.Mesh(shellGeo, shellMat);
    group.add(shell);
    // Glow ring (under)
    const ringGeo = new THREE.RingGeometry(0.7, 1.0, 24);
    const ringMat = new THREE.MeshBasicMaterial({ color, transparent:true, opacity:0.4, side:THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI/2; ring.position.y = -0.55;
    group.add(ring);
    scene.add(group);

    // Name sprite (canvas texture)
    const nameSprite = makeNameSprite(opts.name || 'P', opts.local);
    nameSprite.position.set(0, 1.4, 0);
    group.add(nameSprite);

    return {
      id: opts.id, name: opts.name || 'P', team: opts.team||0,
      color, group, orb, shell, nameSprite,
      pos: new THREE.Vector3(opts.x||0, 0.6, opts.z||0),
      vel: new THREE.Vector3(),
      hp: 100, maxHp: 100,
      stocks: 3, kills: 0,
      alive: true, falling: false,
      respawnT: 0,
      input: { wantsMove:false, moveDir:new THREE.Vector3(), fire:null, dash:false },
      moveTarget: null,
      dashCD: 0, fireCD: 0, hitFlash: 0,
      isLocal: !!opts.local, isAI: !!opts.ai,
      _seed: Math.random()*100,
    };
  }

  function makeNameSprite(name, isLocal){
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const ctx = c.getContext('2d');
    ctx.font = 'bold 32px -apple-system,sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const grad = ctx.createLinearGradient(0,0,0,64);
    grad.addColorStop(0, 'rgba(20,25,55,0.85)');
    grad.addColorStop(1, 'rgba(20,25,55,0.6)');
    ctx.fillStyle = grad;
    roundRect(ctx, 28, 12, 200, 40, 12);
    ctx.fill();
    ctx.strokeStyle = isLocal ? '#ffb86b' : 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 2;
    roundRect(ctx, 28, 12, 200, 40, 12);
    ctx.stroke();
    ctx.fillStyle = isLocal ? '#ffb86b' : '#f4f1ea';
    ctx.fillText(name.slice(0,10), 128, 32);
    const tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent:true, depthTest:false, depthWrite:false });
    const s = new THREE.Sprite(mat);
    s.scale.set(2.2, 0.55, 1);
    s.renderOrder = 999;
    return s;
  }
  function roundRect(ctx,x,y,w,h,r){
    ctx.beginPath();
    ctx.moveTo(x+r,y); ctx.lineTo(x+w-r,y); ctx.quadraticCurveTo(x+w,y,x+w,y+r);
    ctx.lineTo(x+w,y+h-r); ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h);
    ctx.lineTo(x+r,y+h); ctx.quadraticCurveTo(x,y+h,x,y+h-r);
    ctx.lineTo(x,y+r); ctx.quadraticCurveTo(x,y,x+r,y);
    ctx.closePath();
  }

  function placePlayers(modeKey, netCfg){
    players.forEach(p=>scene.remove(p.group));
    players = [];
    mode = modeKey;
    teams = (modeKey === '3v3');

    const palette = [0xffb86b, 0x7fc6ff, 0x7ee0a8, 0xff7a8a, 0xd6a8ff, 0xffe27a];

    let count = 2;
    if (modeKey === 'ffa6') count = 6;
    if (modeKey === '3v3') count = 6;
    if (modeKey === 'duel'){ count = 2; matchTime = 60; } else { matchTime = 120; }

    // netCfg: { humans:[{slot,id,name}], myId, isHost } — humans are real players
    const humanSlots = new Map();
    if (netCfg && netCfg.humans){
      netCfg.humans.forEach(h => humanSlots.set(h.slot, h));
    }

    for (let i=0;i<count;i++){
      const angle = (i / count) * Math.PI * 2;
      const r = arenaRadius * 0.65;
      const human = humanSlots.get(i);
      const isMe = !netCfg || (human && human.id === netCfg.myId) || (!netCfg && i===0);
      const isHuman = !!human;
      const p = createPlayer({
        id: human ? human.id : ('bot'+i),
        name: human ? human.name : (i===0 && !netCfg ? 'YOU' : ('CPU'+i)),
        team: teams ? (i<3?0:1) : i,
        x: Math.cos(angle)*r,
        z: Math.sin(angle)*r,
        color: teams ? (i<3?0xffb86b:0x7fc6ff) : palette[i%palette.length],
        local: isMe,
        ai: !isHuman,
      });
      p.slot = i;
      p.pos.y = 0.6;
      p.group.position.copy(p.pos);
      players.push(p);
    }
    local = players.find(p=>p.isLocal) || players[0];
  }

  // ----- Bullets -----
  function spawnBullet(owner, dir, power){
    const sz = 0.18 + power*0.18;
    const geo = new THREE.SphereGeometry(sz, 12, 12);
    const mat = new THREE.MeshStandardMaterial({
      color: owner.color, emissive: owner.color, emissiveIntensity:0.9,
      roughness:0.2, metalness:0.4
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(owner.pos).add(new THREE.Vector3(dir.x*0.7, 0.1, dir.z*0.7));
    scene.add(m);
    bullets.push({
      mesh: m, owner,
      vel: new THREE.Vector3(dir.x, 0, dir.z).multiplyScalar(12 + power*16),
      life: 1.6, dmg: 8 + power*22, knock: 4 + power*10,
      radius: sz
    });
    SFX.shoot(power);
  }

  // ----- Trail (small fading particle behind bullets/dashes) -----
  function spawnTrail(pos, color, radius){
    const geo = new THREE.SphereGeometry(Math.max(0.08, radius*0.7), 6, 6);
    const mat = new THREE.MeshBasicMaterial({ color, transparent:true, opacity:0.7 });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(pos);
    scene.add(m);
    particles.push({ mesh:m, vel:new THREE.Vector3(0,0.2,0), life:0.35, max:0.5 });
  }

  // ----- Particles (impact bursts) -----
  function burst(pos, color, n=14){
    for (let i=0;i<n;i++){
      const geo = new THREE.SphereGeometry(0.08+Math.random()*0.08, 6, 6);
      const mat = new THREE.MeshBasicMaterial({ color, transparent:true, opacity:1 });
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(pos);
      scene.add(m);
      const ang = Math.random()*Math.PI*2;
      const spd = 2+Math.random()*5;
      particles.push({
        mesh: m, vel: new THREE.Vector3(Math.cos(ang)*spd, 1.5+Math.random()*2, Math.sin(ang)*spd),
        life: 0.6+Math.random()*0.3, max:0.9
      });
    }
  }

  // ----- Camera shake -----
  function shake(amt){ shakeAmount = Math.min(0.8, shakeAmount + amt); }

  // ----- Step -----
  function step(dt){
    // Countdown freeze: tick down but disable inputs/AI/bullets
    if (introT > 0){
      introT -= dt;
      // still animate players visually
      players.forEach(p=>{
        p.group.position.copy(p.pos);
        p.orb.rotation.y += dt*1.5;
        p.shell.rotation.y -= dt*0.8;
      });
      updateCamera(dt);
      UI && UI.updateHud && UI.updateHud(getHudState());
      return;
    }

    // CLIENT MODE: just interpolate received state and gather local input to send
    if (netRole === 'client'){
      gatherLocalInputForSend();
      interpolateClientPlayers(dt);
      // bullets/particles are spawned by visual events from snapshots; just animate particles
      animateParticlesOnly(dt);
      updateCamera(dt);
      timeLeft = clientTimeLeft;
      UI && UI.updateHud && UI.updateHud(getHudState());
      return;
    }

    // Local input (host or solo)
    if (local && local.alive){
      // tap → world target
      const t = Input.consumeMoveTarget();
      if (t){
        const wp = screenToGround(t.sx, t.sy);
        if (wp){
          local.moveTarget = wp;
          burst(new THREE.Vector3(wp.x, 0.05, wp.z), 0xffffff, 4);
        }
      }
      // fire
      const f = Input.consumeFire();
      if (f && local.fireCD<=0){
        // Convert screen drag to world direction (forward = -Z away from cam)
        const dir = screenDragToWorldDir(f.dx, f.dy);
        if (dir){
          spawnBullet(local, dir, f.power);
          local.fireCD = 0.35;
        }
      }
      // dash
      if (Input.consumeDash() && local.dashCD<=0){
        let d;
        if (local.moveTarget){
          d = new THREE.Vector3().subVectors(local.moveTarget, local.pos);
        } else if (local.vel.lengthSq() > 0.1){
          d = new THREE.Vector3(local.vel.x, 0, local.vel.z);
        } else {
          d = new THREE.Vector3(0,0,-1);
        }
        d.y = 0;
        if (d.lengthSq()<0.01) d.set(0,0,-1);
        d.normalize();
        local.vel.add(d.multiplyScalar(14));
        // burst trail for visibility
        for (let k=0;k<6;k++) spawnTrail(local.pos.clone(), local.color, 0.4);
        local.dashCD = 1.2;
        SFX.dash();
        burst(local.pos.clone(), local.color, 10);
      }
    }

    // Apply remote inputs (host mode)
    if (netRole === 'host'){
      players.forEach(p => {
        if (!p.alive || p.isLocal || p.isAI) return;
        const inp = pendingRemoteInputs.get(p.id);
        if (!inp) return;
        if (inp.moveTarget){
          // Clamp to arena
          const tx = inp.moveTarget.x, tz = inp.moveTarget.z;
          const r = Math.hypot(tx,tz);
          const cx = r > arenaRadius*0.95 ? tx/r*arenaRadius*0.95 : tx;
          const cz = r > arenaRadius*0.95 ? tz/r*arenaRadius*0.95 : tz;
          p.moveTarget = new THREE.Vector3(cx, 0.6, cz);
          inp.moveTarget = null;
        }
        if (inp.fire && p.fireCD<=0){
          const d = new THREE.Vector3(inp.fire.dx, 0, inp.fire.dz);
          if (d.lengthSq() > 0){
            d.normalize();
            spawnBullet(p, d, Math.max(0.2, Math.min(1, inp.fire.power||0.6)));
            p.fireCD = 0.35;
          }
          inp.fire = null;
        }
        if (inp.dash && p.dashCD<=0){
          const d = p.moveTarget ? new THREE.Vector3().subVectors(p.moveTarget, p.pos) : new THREE.Vector3(0,0,-1);
          d.y=0; if (d.lengthSq()<0.01) d.set(0,0,-1); d.normalize();
          p.vel.add(d.multiplyScalar(14));
          p.dashCD = 1.2;
          inp.dash = false;
        }
      });
    }

    // AI
    const aiCtx = {
      arenaRadius,
      nearestThreat: (bot) => {
        let nd = Infinity;
        bullets.forEach(b => {
          if (b.owner === bot) return;
          const d = b.mesh.position.distanceTo(bot.pos);
          if (d < nd) nd = d;
        });
        return nd;
      }
    };
    players.forEach(p => {
      if (p.isAI && p.alive){
        // Pick target: nearest enemy
        let best = null, bd = Infinity;
        players.forEach(q => {
          if (q===p || !q.alive) return;
          if (teams && q.team===p.team) return;
          const d = q.pos.distanceTo(p.pos);
          if (d<bd){ bd=d; best=q; }
        });
        p.input.wantsMove=false; p.input.fire=null; p.input.dash=false;
        AI.update(p, best, dt, aiCtx);
        // Apply AI input
        if (p.input.wantsMove){
          p.moveTarget = new THREE.Vector3(
            p.pos.x + p.input.moveDir.x*3,
            0.6,
            p.pos.z + p.input.moveDir.z*3
          );
        }
        if (p.input.fire && p.fireCD<=0){
          spawnBullet(p, new THREE.Vector3(p.input.fire.dx,0,p.input.fire.dz), p.input.fire.power);
          p.fireCD = 0.6;
        }
        if (p.input.dash && p.dashCD<=0){
          const d = new THREE.Vector3(p.input.moveDir.x,0,p.input.moveDir.z);
          if (d.lengthSq()<0.01) d.set(0,0,-1);
          d.normalize();
          p.vel.add(d.multiplyScalar(12));
          p.dashCD = 2.0;
        }
      }
    });

    // Player physics
    players.forEach(p => {
      p.fireCD = Math.max(0, p.fireCD - dt);
      p.dashCD = Math.max(0, p.dashCD - dt);
      p.hitFlash = Math.max(0, p.hitFlash - dt);

      if (!p.alive){
        // Respawn (in 6P/3v3 modes - 1v1 uses stocks but also respawns until stocks=0)
        p.respawnT -= dt;
        if (p.respawnT<=0 && p.stocks>0){
          respawn(p);
        }
        return;
      }

      // Move toward target
      if (p.moveTarget){
        const dx = p.moveTarget.x - p.pos.x;
        const dz = p.moveTarget.z - p.pos.z;
        const d = Math.hypot(dx,dz);
        if (d > 0.15){
          const sp = 7.0; // base speed (slightly faster - feels snappier)
          const ax = (dx/d)*sp, az = (dz/d)*sp;
          p.vel.x += (ax - p.vel.x) * Math.min(1, dt*6.5);
          p.vel.z += (az - p.vel.z) * Math.min(1, dt*6.5);
        } else {
          p.moveTarget = null;
          p.vel.x *= 0.85; p.vel.z *= 0.85;
        }
      } else {
        p.vel.x *= 0.9; p.vel.z *= 0.9;
      }

      // Player-player collision (soft repulsion)
      players.forEach(q => {
        if (q===p || !q.alive) return;
        const dx = p.pos.x - q.pos.x, dz = p.pos.z - q.pos.z;
        const d2 = dx*dx + dz*dz;
        const minD = 1.4;
        if (d2 < minD*minD && d2 > 1e-4){
          const d = Math.sqrt(d2);
          const overlap = (minD - d) * 0.5;
          const nx = dx/d, nz = dz/d;
          p.pos.x += nx * overlap; p.pos.z += nz * overlap;
          p.vel.x += nx * 1.5; p.vel.z += nz * 1.5;
        }
      });

      // Movement trail
      p._trailT = (p._trailT||0) + dt;
      const speed = Math.hypot(p.vel.x, p.vel.z);
      if (speed > 4 && p._trailT > 0.06){
        p._trailT = 0;
        spawnTrail(p.pos.clone(), p.color, 0.35);
      }

      // Integrate
      p.pos.x += p.vel.x * dt;
      p.pos.z += p.vel.z * dt;

      // Falling check
      const r = Math.hypot(p.pos.x, p.pos.z);
      if (!p.falling && r > arenaRadius + 0.2){
        p.falling = true;
      }
      if (p.falling){
        p.pos.y -= (5 + (3 - p.pos.y)*4) * dt;
        if (p.pos.y < -8){
          // KO
          onKO(p);
        }
      } else {
        p.pos.y = 0.6;
      }

      // Apply visuals
      p.group.position.copy(p.pos);
      p.orb.rotation.x += dt*3;
      p.orb.rotation.y += dt*2;
      p.shell.rotation.y -= dt*1.5;

      // hit flash
      const targetEm = 0.3 + p.hitFlash*1.2;
      p.orb.material.emissiveIntensity = targetEm;
    });

    // Bullets
    for (let i=bullets.length-1;i>=0;i--){
      const b = bullets[i];
      b.mesh.position.x += b.vel.x*dt;
      b.mesh.position.z += b.vel.z*dt;
      b.life -= dt;
      // Trail
      b._trailT = (b._trailT||0) + dt;
      if (b._trailT > 0.03){
        b._trailT = 0;
        spawnTrail(b.mesh.position, b.owner.color, b.radius);
      }
      // Collide with players
      let hit = false;
      for (const p of players){
        if (!p.alive || p===b.owner) continue;
        if (teams && p.team === b.owner.team) continue;
        const d = b.mesh.position.distanceTo(p.pos);
        if (d < 0.7 + b.radius){
          p.hp -= b.dmg;
          p.hitFlash = 0.4;
          const k = b.vel.clone().normalize().multiplyScalar(b.knock);
          p.vel.add(k);
          burst(b.mesh.position.clone(), p.color, 12);
          SFX.hit();
          if (p.isLocal) shake(0.25);
          if (b.owner.isLocal) shake(0.08);
          if (p.hp <= 0){ p.hp = 0; onKO(p, b.owner); }
          hit = true; break;
        }
      }
      if (hit || b.life<=0){
        scene.remove(b.mesh);
        b.mesh.geometry.dispose(); b.mesh.material.dispose();
        bullets.splice(i,1);
      }
    }

    // Particles
    for (let i=particles.length-1;i>=0;i--){
      const pa = particles[i];
      pa.mesh.position.x += pa.vel.x*dt;
      pa.mesh.position.y += pa.vel.y*dt;
      pa.mesh.position.z += pa.vel.z*dt;
      pa.vel.y -= 9.8*dt;
      pa.life -= dt;
      pa.mesh.material.opacity = Math.max(0, pa.life/pa.max);
      if (pa.life<=0){
        scene.remove(pa.mesh);
        pa.mesh.geometry.dispose(); pa.mesh.material.dispose();
        particles.splice(i,1);
      }
    }

    // Camera follow local
    if (local){
      cameraTarget.lerp(local.pos, Math.min(1, dt*3.5));
    }
    const tx = cameraTarget.x + cameraOffset.x*0.0;
    const ty = cameraOffset.y;
    const tz = cameraTarget.z + cameraOffset.z;
    camera.position.x += (cameraTarget.x*0.3 + 0 - camera.position.x) * Math.min(1, dt*2);
    camera.position.y += (ty + cameraTarget.y - camera.position.y) * Math.min(1, dt*2);
    camera.position.z += (cameraTarget.z*0.3 + cameraOffset.z - camera.position.z) * Math.min(1, dt*2);
    // shake
    if (shakeAmount > 0.001){
      camera.position.x += (Math.random()-0.5)*shakeAmount;
      camera.position.y += (Math.random()-0.5)*shakeAmount;
      shakeAmount *= 0.85;
    }
    camera.lookAt(cameraTarget.x, 0.5, cameraTarget.z);

    // Timer
    timeLeft -= dt;
    if (timeLeft <= 0){
      timeLeft = 0;
      finishMatch();
    }

    // UI update
    UI && UI.updateHud && UI.updateHud(getHudState());
  }

  function getHudState(){
    const enemyName = teams ? 'TEAM B' : (mode==='ffa6' ? 'ALIVE' : 'CPU');
    let selfScore = local ? local.kills : 0;
    let enemyScore = 0;
    if (teams){
      selfScore = players.filter(p=>p.team===0).reduce((s,p)=>s+p.kills,0);
      enemyScore = players.filter(p=>p.team===1).reduce((s,p)=>s+p.kills,0);
    } else if (mode==='ffa6'){
      enemyScore = players.filter(p=>p.alive && p!==local).length;
    } else {
      enemyScore = (players.find(p=>p!==local) || {kills:0}).kills;
    }
    return {
      timeLeft, hp: local?local.hp:0, maxHp: local?local.maxHp:100,
      selfScore, enemyScore, enemyName,
      charge: Input.getCharge(),
      stocks: local ? local.stocks : 0,
      dashReady: local ? local.dashCD <= 0 : false,
      lblSelf: local ? local.name : 'YOU',
      lblEnemy: enemyName,
    };
  }
  function avgTeamHp(t){
    const arr = players.filter(p=>p.team===t);
    if (!arr.length) return 0;
    return arr.reduce((s,p)=>s+(p.alive?p.hp:0),0)/arr.length;
  }

  function onKO(p, killer){
    if (!p.alive) return;
    p.alive = false; p.falling = false;
    burst(p.pos.clone(), p.color, 26);
    SFX.fall();
    if (p.isLocal) shake(0.5);
    p.stocks -= 1;
    if (killer){ killer.kills += 1; }
    // Kill feed
    if (UI && UI.killFeed){
      const killerName = killer ? killer.name : 'OUT';
      UI.killFeed(`${killerName} → ${p.name}`);
    }
    if (UI && UI.bigText){
      if (killer && killer.isLocal) UI.bigText('KO!');
      else if (p.isLocal) UI.bigText('やられた...');
    }
    if (p.stocks > 0){
      p.respawnT = 1.6;
      p.group.visible = false;
    } else {
      p.group.visible = false;
      // Check end condition
      checkEnd();
    }
  }
  function respawn(p){
    // Find safe spawn near center, away from enemies
    let bestPos = new THREE.Vector3(0,0.6,0);
    let bestScore = -Infinity;
    for (let i=0;i<8;i++){
      const a = Math.random()*Math.PI*2;
      const r = arenaRadius*0.4;
      const c = new THREE.Vector3(Math.cos(a)*r, 0.6, Math.sin(a)*r);
      let minD = Infinity;
      players.forEach(q => {
        if (q===p || !q.alive) return;
        minD = Math.min(minD, c.distanceTo(q.pos));
      });
      if (minD > bestScore){ bestScore = minD; bestPos = c; }
    }
    p.pos.copy(bestPos);
    p.vel.set(0,0,0); p.hp = p.maxHp;
    p.alive = true; p.falling = false; p.group.visible = true;
    p.moveTarget = null;
    burst(p.pos.clone(), p.color, 16);
  }
  function checkEnd(){
    // 1v1 / 1v1ai / duel: someone has 0 stocks → end
    if (mode==='1v1' || mode==='1v1ai' || mode==='duel'){
      const dead = players.find(p=>p.stocks<=0);
      if (dead) finishMatch();
    } else if (mode==='ffa6'){
      const alive = players.filter(p=>p.stocks>0);
      if (alive.length<=1) finishMatch();
    } else if (mode==='3v3'){
      const t0 = players.filter(p=>p.team===0 && p.stocks>0).length;
      const t1 = players.filter(p=>p.team===1 && p.stocks>0).length;
      if (t0===0 || t1===0) finishMatch();
    }
  }
  function finishMatch(){
    if (!running) return;
    running = false;
    // Determine winner
    let result = 'draw';
    if (mode==='1v1' || mode==='1v1ai' || mode==='duel'){
      const me = local, enemy = players.find(p=>p!==local);
      if (me.stocks > enemy.stocks) result='win';
      else if (me.stocks < enemy.stocks) result='lose';
      else if (me.kills > enemy.kills) result='win';
      else if (me.kills < enemy.kills) result='lose';
    } else if (mode==='ffa6'){
      const ranked = [...players].sort((a,b)=> b.kills - a.kills || b.stocks - a.stocks);
      result = ranked[0]===local ? 'win' : 'lose';
    } else if (mode==='3v3'){
      const k0 = players.filter(p=>p.team===0).reduce((s,p)=>s+p.kills,0);
      const k1 = players.filter(p=>p.team===1).reduce((s,p)=>s+p.kills,0);
      result = k0>k1?'win':(k0<k1?'lose':'draw');
    }
    if (result==='win') SFX.win(); else SFX.lose();
    const enemySum = teams
      ? players.filter(p => p.team !== (local?local.team:0)).reduce((s,p)=>s+p.kills,0)
      : players.filter(p=>p!==local).reduce((s,p)=>s+p.kills,0);
    const payload = {
      result,
      self: local ? local.kills : 0,
      enemy: enemySum
    };
    if (netRole === 'host'){
      try { Net.sendState && Net.sendState({ end: payload }); } catch(e){}
    }
    onEnd && onEnd(payload);
  }

  // ===== Networking helpers =====
  let clientTimeLeft = 120;
  let clientSnapshots = []; // {t, players:[{slot,x,z,y,hp,alive,stocks,kills}], bullets:[{x,z,color}]}
  let clientLastSpawnIds = new Set();

  function gatherLocalInputForSend(){
    if (!local) return;
    // Queue local actions and send each frame at STATE_HZ
    stateAccum += 1/60;
    if (stateAccum < 1/STATE_HZ) {
      // still pull events
      const t = Input.consumeMoveTarget();
      if (t){
        const wp = screenToGround(t.sx, t.sy);
        if (wp){ Net.sendInput({ moveTarget:{x:wp.x, z:wp.z} }); }
      }
      const f = Input.consumeFire();
      if (f){
        const dir = screenDragToWorldDir(f.dx, f.dy);
        if (dir){ Net.sendInput({ fire:{ dx:dir.x, dz:dir.z, power:f.power } }); }
      }
      if (Input.consumeDash()){ Net.sendInput({ dash:true }); }
      return;
    }
    stateAccum = 0;
  }

  function interpolateClientPlayers(dt){
    // Snap to latest snapshot positions with smoothing
    if (!clientSnapshots.length) return;
    const snap = clientSnapshots[clientSnapshots.length-1];
    snap.players.forEach(sp => {
      const p = players[sp.slot];
      if (!p) return;
      const tx = sp.x, tz = sp.z, ty = sp.y;
      p.pos.x += (tx - p.pos.x) * Math.min(1, dt*12);
      p.pos.z += (tz - p.pos.z) * Math.min(1, dt*12);
      p.pos.y += (ty - p.pos.y) * Math.min(1, dt*12);
      p.hp = sp.hp; p.stocks = sp.stocks; p.kills = sp.kills;
      const wasAlive = p.alive;
      p.alive = sp.alive;
      p.group.visible = sp.alive || (sp.y > -7);
      p.group.position.copy(p.pos);
      p.orb.rotation.x += dt*3; p.orb.rotation.y += dt*2;
      p.shell.rotation.y -= dt*1.5;
      if (wasAlive && !sp.alive){ burst(p.pos.clone(), p.color, 20); SFX.fall(); }
    });
    // Render bullets from snapshot (simple replace)
    const sb = snap.bullets || [];
    while (bullets.length > sb.length){
      const b = bullets.pop();
      scene.remove(b.mesh); b.mesh.geometry.dispose(); b.mesh.material.dispose();
    }
    for (let i=0;i<sb.length;i++){
      const bs = sb[i];
      if (!bullets[i]){
        const geo = new THREE.SphereGeometry(0.22, 10, 10);
        const mat = new THREE.MeshStandardMaterial({ color: bs.color, emissive: bs.color, emissiveIntensity:0.9 });
        const m = new THREE.Mesh(geo, mat);
        scene.add(m);
        bullets.push({ mesh:m });
      }
      const b = bullets[i];
      b.mesh.position.x += (bs.x - b.mesh.position.x) * Math.min(1, dt*16);
      b.mesh.position.z += (bs.z - b.mesh.position.z) * Math.min(1, dt*16);
      b.mesh.position.y = 0.7;
      b.mesh.material.color.setHex(bs.color);
    }
  }

  function animateParticlesOnly(dt){
    for (let i=particles.length-1;i>=0;i--){
      const pa = particles[i];
      pa.mesh.position.x += pa.vel.x*dt;
      pa.mesh.position.y += pa.vel.y*dt;
      pa.mesh.position.z += pa.vel.z*dt;
      pa.vel.y -= 9.8*dt;
      pa.life -= dt;
      pa.mesh.material.opacity = Math.max(0, pa.life/pa.max);
      if (pa.life<=0){
        scene.remove(pa.mesh);
        pa.mesh.geometry.dispose(); pa.mesh.material.dispose();
        particles.splice(i,1);
      }
    }
  }

  function updateCamera(dt){
    if (local) cameraTarget.lerp(local.pos, Math.min(1, dt*3.5));
    camera.position.x += (cameraTarget.x*0.3 - camera.position.x) * Math.min(1, dt*2);
    camera.position.y += (cameraOffset.y - camera.position.y) * Math.min(1, dt*2);
    camera.position.z += (cameraTarget.z*0.3 + cameraOffset.z - camera.position.z) * Math.min(1, dt*2);
    if (shakeAmount > 0.001){
      camera.position.x += (Math.random()-0.5)*shakeAmount;
      camera.position.y += (Math.random()-0.5)*shakeAmount;
      shakeAmount *= 0.85;
    }
    camera.lookAt(cameraTarget.x, 0.5, cameraTarget.z);
  }

  function broadcastStateIfHost(dt){
    if (netRole !== 'host') return;
    stateAccum += dt;
    if (stateAccum < 1/STATE_HZ) return;
    stateAccum = 0;
    const snap = {
      time: timeLeft,
      players: players.map(p => ({
        slot: p.slot, x:p.pos.x, z:p.pos.z, y:p.pos.y,
        hp:p.hp, alive:p.alive, stocks:p.stocks, kills:p.kills
      })),
      bullets: bullets.map(b => ({ x:b.mesh.position.x, z:b.mesh.position.z, color:b.owner.color }))
    };
    Net.sendState(snap);
  }

  function onNetState(payload){
    if (payload.end){
      // match ended
      onEnd && onEnd(payload.end);
      running = false;
      return;
    }
    clientTimeLeft = payload.time;
    clientSnapshots.push(payload);
    if (clientSnapshots.length > 4) clientSnapshots.shift();
  }

  function onNetInput(peerId, input){
    let cur = pendingRemoteInputs.get(peerId);
    if (!cur){ cur = { moveTarget:null, fire:null, dash:false }; pendingRemoteInputs.set(peerId, cur); }
    if (input.moveTarget) cur.moveTarget = input.moveTarget;
    if (input.fire) cur.fire = input.fire;
    if (input.dash) cur.dash = true;
  }

  // ----- Screen → world helpers -----
  function screenToGround(sx, sy){
    const rect = canvas.getBoundingClientRect();
    const nx = ((sx - rect.left) / rect.width) * 2 - 1;
    const ny = -(((sy - rect.top) / rect.height) * 2 - 1);
    raycaster.setFromCamera({x:nx,y:ny}, camera);
    const hit = new THREE.Vector3();
    raycaster.ray.intersectPlane(groundPlane, hit);
    if (!hit) return null;
    // clamp inside arena
    const r = Math.hypot(hit.x, hit.z);
    if (r > arenaRadius*0.95){
      hit.x = hit.x / r * arenaRadius*0.95;
      hit.z = hit.z / r * arenaRadius*0.95;
    }
    hit.y = 0.6;
    return hit;
  }
  function screenDragToWorldDir(dx, dy){
    // Drag screen vector; camera looks along -Z roughly. Map dx→world X, -dy→world -Z
    // Use camera's forward/right to be accurate
    const fwd = new THREE.Vector3(); camera.getWorldDirection(fwd); fwd.y=0; fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0,1,0)).normalize();
    // drag direction: away from anchor → fire direction in that screen direction
    // up on screen = forward in world (along fwd), right = right
    const v = new THREE.Vector3()
      .addScaledVector(right, dx)
      .addScaledVector(fwd, -dy);
    if (v.lengthSq() < 1e-3) return null;
    v.y = 0; v.normalize();
    return v;
  }

  // ----- Loop -----
  function loop(){
    if (!running){ return; }
    requestAnimationFrame(loop);
    if (paused){ renderer.render(scene, camera); return; }
    const dt = Math.min(0.05, clock.getDelta());
    step(dt);
    broadcastStateIfHost(dt);
    if (scene.userData.backdrop) scene.userData.backdrop.rotation.y += dt*0.02;
    renderer.render(scene, camera);
  }

  // ----- Public -----
  function start(modeKey, endCb, cfg){
    onEnd = endCb;
    netCfg = cfg || null;
    netRole = cfg ? cfg.role : 'solo';
    pendingRemoteInputs = new Map();
    clientSnapshots = [];
    stateAccum = 0;
    bullets.forEach(b=>scene.remove(b.mesh)); bullets=[];
    particles.forEach(p=>scene.remove(p.mesh)); particles=[];
    placePlayers(modeKey, cfg);
    timeLeft = matchTime; // matchTime may be adjusted in placePlayers (duel)
    running = true; paused = false;
    clock.start();
    cameraTarget.copy(local.pos);
    // Wire net callbacks
    if (netRole === 'host'){
      Net.onInput = onNetInput;
    } else if (netRole === 'client'){
      Net.onState = onNetState;
    }
    // Countdown intro
    introSeq();
    loop();
  }

  // Countdown / "FIGHT" intro
  let introT = 0;
  function introSeq(){
    introT = 3.2; // freeze a bit
    if (UI && UI.bigText){
      setTimeout(()=>UI.bigText('3'), 0);
      setTimeout(()=>UI.bigText('2'), 700);
      setTimeout(()=>UI.bigText('1'), 1400);
      setTimeout(()=>UI.bigText('FIGHT!'), 2100);
    }
  }
  function pause(){ paused = true; }
  function resume(){ paused = false; clock.getDelta(); }
  function stop(){
    running = false;
  }

  return { init, start, pause, resume, stop };
})();
