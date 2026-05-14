/* ===== Simple AI controller ===== */
const AI = (() => {
  function update(bot, target, dt, ctx){
    if (!bot.alive || !target || !target.alive) return;
    bot._t = (bot._t||0) + dt;

    // Move toward target but try to stay on platform (radius check)
    const dx = target.pos.x - bot.pos.x;
    const dz = target.pos.z - bot.pos.z;
    const dist = Math.hypot(dx, dz);

    // Strafe perpendicular sometimes
    const strafe = Math.sin(bot._t*1.4 + (bot._seed||0));
    const px = -dz / (dist||1), pz = dx / (dist||1);
    const desiredDist = 6 + Math.sin(bot._t*0.6)*1.5;
    const towardX = dx / (dist||1), towardZ = dz / (dist||1);

    let moveX, moveZ;
    if (dist > desiredDist + 1){
      moveX = towardX + px*strafe*0.5;
      moveZ = towardZ + pz*strafe*0.5;
    } else if (dist < desiredDist - 1){
      moveX = -towardX + px*strafe*0.5;
      moveZ = -towardZ + pz*strafe*0.5;
    } else {
      moveX = px*strafe;
      moveZ = pz*strafe;
    }

    // Avoid edge — push toward center if near edge
    const r = Math.hypot(bot.pos.x, bot.pos.z);
    if (r > ctx.arenaRadius * 0.78){
      const cx = -bot.pos.x / (r||1), cz = -bot.pos.z / (r||1);
      moveX = moveX*0.3 + cx*1.2;
      moveZ = moveZ*0.3 + cz*1.2;
    }

    const mag = Math.hypot(moveX, moveZ) || 1;
    bot.input.moveDir.x = moveX/mag;
    bot.input.moveDir.z = moveZ/mag;
    bot.input.wantsMove = true;

    // Fire timing
    bot._fireCD = (bot._fireCD || 0) - dt;
    if (bot._fireCD <= 0 && dist < 14){
      // Lead target slightly
      const lead = 0.25;
      const tx = target.pos.x + (target.vel?target.vel.x*lead:0);
      const tz = target.pos.z + (target.vel?target.vel.z*lead:0);
      const ax = tx - bot.pos.x, az = tz - bot.pos.z;
      const am = Math.hypot(ax,az)||1;
      bot.input.fire = { dx: ax/am, dz: az/am, power: 0.6 + Math.random()*0.4 };
      bot._fireCD = 0.9 + Math.random()*0.7;
    }

    // Dash to evade if shot near
    bot._dashCD = (bot._dashCD || 0) - dt;
    if (bot._dashCD <= 0 && ctx.nearestThreat && ctx.nearestThreat(bot) < 1.6){
      bot.input.dash = true;
      bot._dashCD = 2.5 + Math.random()*1.5;
    }
  }
  return { update };
})();
