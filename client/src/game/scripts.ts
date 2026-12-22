// Scripts as objects: turning them on and off, and values that hold something.
import { LuaError } from '@shared/luau/value';
import type { Instance } from './instance';
import { hooks, prop } from './reflect';

const set = (i: Instance, on: boolean) => {
  if ((i.p.Enabled !== false) === on) return false;
  i.p.Enabled = on;
  if (on) i.g.wake(i);
  else i.g.halt(i);
};
prop('BaseScript', 'Enabled', { get: (i) => i.p.Enabled !== false, set });
prop('BaseScript', 'Disabled', { get: (i) => i.p.Enabled === false, set: (i, v: boolean) => set(i, !v) });
hooks('BaseScript', { enter: (i) => i.g.wake(i), move: (i) => i.g.wake(i), end: (i) => i.g.halt(i) });
for (const c of ['Script', 'ModuleScript'])
  prop(c, 'Source', {
    type: 's',
    get: () => {
      throw new LuaError("The current thread cannot access 'Source' (lacking capability PluginOrOpenCloud)");
    },
    set: () => {
      throw new LuaError("The current thread cannot write 'Source' (lacking capability PluginOrOpenCloud)");
    },
  });
