# Quick Fuel: gas station simulator (VR)

Work the pumps at a busy gas station in VR. Drivers pull up to two pumps and tell you what they want in a speech bubble. Give them the right fuel and the right amount, wipe their windshield, take their money, and keep your rating above 2.5 stars or you're fired.

It runs in the browser with WebXR, so on a Meta Quest you just open a link. No app store, no sideloading. It also plays with a mouse and keyboard.

## Play on a Meta Quest

1. Put this folder on any HTTPS web host (for example GitHub Pages, see below).
2. On the headset, open the link in the **Meta Quest Browser**.
3. Press **Enter VR**. Stand in a clear space of about 2 × 2 m.

### Controls (Quest controllers)

| Action | Control |
| --- | --- |
| Press a pump button / menu button | Point the laser at it, pull the **trigger** |
| Grab nozzle, squeegee, card, cash | **Grip** button (works up close, or point the laser at it) |
| Pump fuel | Hold the **trigger** while the nozzle is in the fuel door. Squeeze gently to pump slowly |
| Latch the nozzle | Let go of the grip while the nozzle is in the car: it keeps pumping by itself until the tank is full |
| Walk / turn | Left stick / right stick (snap turn) |

### Controls (computer)

Mouse to look, WASD to walk, click (or E) to grab / press / drop, hold Space or the right mouse button to pump (hold Shift as well to pump slowly), Esc to pause.

## How a customer works

1. Read the bubble above the car: fuel grade (87 Regular, 89 Plus, 93 Premium or Diesel) and either **Fill it up** or a dollar amount.
2. Press that grade on the pump.
3. Grab the nozzle and push it into the glowing fuel door.
4. Pump. A fill-up stops by itself when the tank is full. A dollar amount is up to you, so stop on the number.
5. Hang the nozzle back up. The driver hands you a **card** (tap it on the pump's card reader) or **cash** (drop it in the orange CASH box).
6. If they asked, wipe the windshield with the squeegee from the bucket at the end of the island before you take the payment.

Scoring: 5 stars per customer, minus stars for the wrong grade, a short fill, overcharging, a dirty windshield they asked about, or a long wait. Tips depend on stars. Diesel in a gas car (or gas in a diesel truck) costs $40 in repairs. Spilled fuel and overcharges come out of your tips. Customers who run out of patience drive off, and if you already pumped fuel into their car, you pay for it.

Each shift lasts 4 minutes (8:00 AM to 4:00 PM in game). Later days bring more customers, more trucks and less patience. Your pay is an $80 wage plus tips.

## Hosting on GitHub Pages

Settings → Pages → Deploy from a branch → pick the branch and `/ (root)`. WebXR needs HTTPS, which Pages provides.

To run locally: `python3 -m http.server` in this folder, then open `http://localhost:8000`. Headsets need HTTPS, so for a headset use a real host or a tunnel.

## Files

- `index.html`: start screen and desktop HUD
- `js/main.js`: game logic, VR and desktop input, scoring
- `js/world.js`: the station, pumps, cars and props (all built from simple shapes, no downloads)
- `js/ui.js`: in-world text panels, buttons and popups
- `js/audio.js`: synthesized sound effects
- `js/vendor/`: three.js r180 (MIT license)
