// What the AI team puts up in Play mode while Claude is still thinking: a hologram plan of the kind
// of thing you asked for ("make a house" gets a house), built block by block until the real parts
// arrive. Only a picture for the build: none of it ever goes into the game.

/** Center and size in studs. The ground is y = 0 and the front faces +Z. */
export interface PlanBlock {
  at: [number, number, number];
  size: [number, number, number];
}

const b = (x: number, y: number, z: number, w: number, h: number, d: number): PlanBlock => ({ at: [x, y, z], size: [w, h, d] });

/** Blocks in the order they go up: from the ground, and nothing hanging in the air on its own. */
export const PLANS: Record<string, PlanBlock[]> = {
  house: [
    b(0, 0.3, 0, 10, 0.6, 8),
    b(-3.2, 2.6, 3.7, 3.6, 4, 0.6),
    b(3.2, 2.6, 3.7, 3.6, 4, 0.6),
    b(-4.7, 2.6, 0, 0.6, 4, 6.8),
    b(4.7, 2.6, 0, 0.6, 4, 6.8),
    b(-2.5, 2.6, -3.7, 5, 4, 0.6),
    b(2.5, 2.6, -3.7, 5, 4, 0.6),
    b(0, 4.1, 3.7, 2.8, 1, 0.6),
    b(0, 5.1, 0, 11, 1, 9),
    b(0, 6.1, 0, 8, 1, 9),
    b(0, 7.1, 0, 4.6, 1, 9),
    b(2.9, 7.6, -2, 1.4, 2, 1.4),
  ],
  tower: [
    b(0, 0.5, 0, 8, 1, 8),
    b(0, 2.5, 0, 6, 3, 6),
    b(0, 5.5, 0, 5.4, 3, 5.4),
    b(0, 8.5, 0, 5, 3, 5),
    b(0, 10.4, 0, 6.4, 0.8, 6.4),
    b(-2.5, 11.4, 2.5, 1.4, 1.2, 1.4),
    b(2.5, 11.4, 2.5, 1.4, 1.2, 1.4),
    b(-2.5, 11.4, -2.5, 1.4, 1.2, 1.4),
    b(2.5, 11.4, -2.5, 1.4, 1.2, 1.4),
  ],
  car: [
    b(-2.6, 0.9, 1.9, 1.8, 1.8, 0.9),
    b(2.6, 0.9, 1.9, 1.8, 1.8, 0.9),
    b(-2.6, 0.9, -1.9, 1.8, 1.8, 0.9),
    b(2.6, 0.9, -1.9, 1.8, 1.8, 0.9),
    b(0, 1.7, 0, 9, 1.4, 3.8),
    b(-0.4, 3.2, 0, 4.6, 1.6, 3.4),
    b(4.7, 1.4, 0, 0.5, 0.6, 3.8),
    b(-4.7, 1.4, 0, 0.5, 0.6, 3.8),
  ],
  steps: [
    b(-4.4, 0.4, 2.6, 3, 0.8, 3),
    b(-0.8, 1.2, 3, 2.6, 0.8, 2.6),
    b(2.8, 2, 2, 2.6, 0.8, 2.6),
    b(4.4, 2.8, -1.2, 2.4, 0.8, 2.4),
    b(1.6, 3.6, -3.4, 2.4, 0.8, 2.4),
    b(-2, 4.4, -3.2, 2.4, 0.8, 2.4),
    b(-4.6, 5.2, -0.8, 3, 0.8, 3),
    b(-4.6, 7, -0.8, 0.5, 2.8, 0.5),
  ],
  tree: [
    b(0, 0.3, 0, 7, 0.6, 7),
    b(0, 2, 0, 1.6, 2.8, 1.6),
    b(0, 4.6, 0, 1.4, 2.4, 1.4),
    b(0, 6.4, 0, 6.6, 1.8, 6.6),
    b(0, 8.2, 0, 4.8, 1.8, 4.8),
    b(0, 9.9, 0, 2.8, 1.6, 2.8),
    b(2.7, 1, 2.6, 1.4, 1, 1.4),
    b(-2.8, 1, 1.8, 1.2, 0.8, 1.2),
  ],
  blocks: [
    b(-3, 1.25, 1.4, 2.5, 2.5, 2.5),
    b(0, 1.25, 1.4, 2.5, 2.5, 2.5),
    b(3, 1.25, 1.4, 2.5, 2.5, 2.5),
    b(-3, 1.25, -1.4, 2.5, 2.5, 2.5),
    b(0, 1.25, -1.4, 2.5, 2.5, 2.5),
    b(3, 1.25, -1.4, 2.5, 2.5, 2.5),
    b(-1.5, 3.75, 0, 2.5, 2.5, 2.5),
    b(1.5, 3.75, 0, 2.5, 2.5, 2.5),
    b(0, 6.25, 0, 2.5, 2.5, 2.5),
  ],
};

const KINDS: [string, RegExp][] = [
  ['house', /\b(house|home|cabin|cottage|hut|shop|store|school|building|hotel|mansion|room|cafe|restaurant|barn|bank|hospital)s?\b/],
  ['steps', /\b(obby|obbies|parkour|stage|stair|staircase|jump|platform|checkpoint)s?\b/],
  ['tower', /\b(tower|castle|fort|fortress|skyscraper|kingdom|palace|city|cities|lighthouse)s?\b/],
  ['car', /\b(car|truck|bus|buse|van|kart|vehicle|race ?track|racing)s?\b/],
  ['tree', /\b(tree|forest|garden|park|jungle|wood|nature|farm)s?\b/],
];

/** Which plan fits what was asked: whatever is named first ("a castle in a forest" is a castle). */
export function planFor(prompt: string): string {
  const text = prompt.toLowerCase();
  let best = 'blocks';
  let at = Infinity;
  for (const [kind, re] of KINDS) {
    const i = text.search(re);
    if (i >= 0 && i < at) {
      best = kind;
      at = i;
    }
  }
  return best;
}
