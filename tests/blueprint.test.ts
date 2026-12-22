import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PLANS, planFor } from '../shared/blueprint';

test('the blueprint fits what was asked for', () => {
  assert.equal(planFor('make a house'), 'house');
  assert.equal(planFor('Build me a cozy house'), 'house');
  assert.equal(planFor('Build an obby with 10 stages'), 'steps');
  assert.equal(planFor('a parkour map'), 'steps');
  assert.equal(planFor('A castle in a forest'), 'tower');
  assert.equal(planFor('add some trees'), 'tree');
  assert.equal(planFor('RACING cars please'), 'car');
  assert.equal(planFor('Make a lava floor that kills'), 'blocks');
  assert.equal(planFor(''), 'blocks');
  // Parts of other words don't count.
  assert.equal(planFor('a scary card shopping spree'), 'blocks');
});

test('every plan stands on the ground and goes up from there', () => {
  for (const [name, plan] of Object.entries(PLANS)) {
    assert.ok(plan.length >= 6 && plan.length <= 14, `${name} has ${plan.length} blocks`);
    plan.forEach((k, i) => {
      const bottom = k.at[1] - k.size[1] / 2;
      assert.ok(k.size.every((v) => v > 0) && bottom >= -0.01, `${name} ${i} is above the ground`);
      assert.ok(Math.abs(k.at[0]) + k.size[0] / 2 <= 6.5 && Math.abs(k.at[2]) + k.size[2] / 2 <= 6.5, `${name} ${i} fits on the site`);
    });
    assert.ok(plan[0].at[1] - plan[0].size[1] / 2 < 0.1, `${name} starts on the ground`);
  }
});
