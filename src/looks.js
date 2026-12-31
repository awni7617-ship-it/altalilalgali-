// What you look like on the map: the kinds and colours to choose from, and how each becomes a picture.
import { carDraws, carCut, lin } from './figure.js';
import { walkerDraws } from './walk.js';
export const CARS = [['car', 'Sedan'], ['suv', 'SUV'], ['pickup', 'Pickup']];
export const PAINTS = [['white', 'White', '#d9dee8'], ['silver', 'Silver', '#8b95a5'], ['black', 'Black', '#15181f'], ['red', 'Red', '#c01f26'], ['orange', 'Orange', '#ff6a2b'], ['sand', 'Sand', '#c7ae86'], ['green', 'Green', '#1f6f54'], ['ice', 'Ice blue', '#7fd4f5'], ['blue', 'Blue', '#1f55c9']];
export const STYLES = [['short', 'Short'], ['pony', 'Ponytail'], ['scarf', 'Scarf'], ['cap', 'Cap']];
export const SKINS = [['1', 'Very light', '#f6d3b8'], ['2', 'Light', '#e6b48d'], ['3', 'Medium', '#c98f68'], ['4', 'Tan', '#a06a45'], ['5', 'Brown', '#74492f'], ['6', 'Dark', '#4a2e20']];
export const HAIRS = [['black', 'Black', '#1b1512'], ['brown', 'Brown', '#4a2c1a'], ['fair', 'Fair', '#c79a56'], ['red', 'Red', '#8f3a1c'], ['grey', 'Grey', '#9a9ca3']];
export const JACKETS = [['orange', 'Orange', '#ff6a2b', '#f1e7d8', '#1f2c47'], ['red', 'Red', '#d2303a', '#f1e7d8', '#1f2c47'], ['yellow', 'Yellow', '#ffc22e', '#33405f', '#2a3148'], ['green', 'Green', '#2fbf8f', '#f1e7d8', '#1f2c47'], ['ice', 'Ice blue', '#7fd4f5', '#20365f', '#1f2c47'], ['violet', 'Violet', '#7c5cff', '#efe3ff', '#1f2c47'], ['white', 'White', '#dbe2ec', '#ff6a2b', '#ff6a2b'], ['black', 'Black', '#24272f', '#8fe3ff', '#ff6a2b']];
export const LOOK = { as: 'auto', car: 'car', paint: 'white', style: 'short', skin: '3', hair: 'black', jacket: 'orange' };
const find = (l, k) => l.find(x => x[0] === k) || l[0], put = (M, i, c, r) => { M.set(lin(c), i * 4); M[i * 4 + 3] = r; };
export const nameOf = (l, k) => find(l, k)[1];
const HALO = { night: [.16, .55, .78], day: [.06, .36, .98], lost: [.5, .55, .62] };

// vp: figure space to screen; floor: the same without any lean, for what lies on the ground
export function carScene(m, look, { vp, floor = vp, night = true, lost, spin, steer, nose, lean, brake = 0, alpha = 1, beam = true }) {
  const kind = find(CARS, look.car)[0], c = m.cars[kind], z = c.size, M = new Float32Array(64); put(M, 0, find(PAINTS, look.paint)[2], .4);
  return { draws: carDraws(m, kind, { spin, steer, nose, lean }), mats: M, trim: lin('#23262e'), cut: carCut(c), vp, floor, lo: [-z.half - .27, -z.rear - .06, -.02], hi: [z.half + .27, z.front + .06, z.high + .14], night, brake, alpha, foot: [z.half, (z.front + z.rear) / 2, (z.front - z.rear) / 2, .4], halo: HALO[lost ? 'lost' : night ? 'night' : 'day'], beam: night && beam && !lost ? [.55, 1, 9, 0] : null, lampAt: [c.lamp.x, c.lamp.y] };
}
export function walkScene(m, look, { vp, floor = vp, night = true, lost, pose, alpha = 1, aim = false }) {
  const M = new Float32Array(64), j = find(JACKETS, look.jacket), style = find(STYLES, look.style)[0]; put(M, 4, find(SKINS, look.skin)[2], .5); put(M, 5, find(HAIRS, look.hair)[2], .6); put(M, 6, j[2], .72); put(M, 7, '#2c3a56', .85); put(M, 8, '#e9edf5', .6); put(M, 9, j[4], .75); put(M, 10, j[3], .8);
  return { draws: walkerDraws(m, style, pose), mats: M, trim: lin('#1a202c'), vp, floor, lo: [-.62, -.95, -.03], hi: [.62, .85, 1.97], night, brake: 0, alpha, foot: [.25, .25, 0, .25], halo: HALO[lost ? 'lost' : night ? 'night' : 'day'], beam: aim ? [night ? .5 : .75, 0, 1.9, .62] : null, lampAt: [0, 0] };
}
