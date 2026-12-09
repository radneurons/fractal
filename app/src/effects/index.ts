// Importing an effect module registers it. Order = the order of the effect grid (keys 1–9, 0, Shift+1–9, Shift+0).
import './broadside.ts';
import './elements.ts';
import './mission.ts';
import './swarm.ts';
import './chrome.ts';
import './droste.ts';
import './press.ts';
import './popup.ts';
import './signal.ts';
import './neon.ts';
import './ransom.ts';
import './mandala.ts';
import './fireworks.ts';
import './sumi.ts';
import './monolith.ts';
import './karaoke.ts';
import './breakout.ts';
import './editorial.ts';
import './coldsnap.ts';
import './foundry.ts';
import './zinepunk.ts';
// the second wave: fifteen more
import './eclipse.ts';
import './marble.ts';
import './holofoil.ts';
import './riso.ts';
import './thermal.ts';
import './prism.ts';
import './stainedglass.ts';
import './aurora.ts';
import './glitch.ts';
import './laser.ts';
import './outrun.ts';
import './splitflap.ts';
import './cardstunt.ts';
import './bricks.ts';
import './scorch.ts';
// 3D
import './flight.ts';
import './wormhole.ts';
import './gravitywell.ts';
import './neoncity.ts';
import './bullettime.ts';
import './freefall.ts';
// SDK effects: every file in effects/user/ is discovered at build time and hot-reloads in `npm run dev`.
const user = import.meta.glob('./user/*.ts', { eager: true });
void user;
