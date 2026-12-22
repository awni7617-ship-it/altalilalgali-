// Events: part.Touched:Connect(...), :Once, :Wait and the connections they return.

import { func } from '@shared/luau/lualib';
import { Host, LuaError, type NativeFn } from '@shared/luau/value';
import { type Thread, type VM, Yield } from '@shared/luau/vm';

/** The script (or module) a thread belongs to. */
export interface Owner {
  side: 'server' | 'client';
  dead: boolean;
}

export class Connection extends Host {
  connected = true;
  constructor(
    readonly signal: Signal,
    readonly fn: unknown,
    readonly owner: Owner | null,
    readonly once: boolean,
    /** Called by the runtime itself, not by a script. */
    readonly native: ((...a: any[]) => void) | null = null,
  ) {
    super();
  }
  get luaType() {
    return 'RBXScriptConnection';
  }
  toString() {
    return 'Connection';
  }
  disconnect() {
    if (!this.connected) return;
    this.connected = false;
    this.signal.drop(this);
  }
  luaIndex(key: unknown): unknown {
    if (key === 'Connected') return this.connected;
    if (key === 'Disconnect' || key === 'disconnect') return DISCONNECT;
    throw new LuaError(`${String(key)} is not a valid member of RBXScriptConnection`);
  }
}
const DISCONNECT: NativeFn = (c: unknown) => {
  if (!(c instanceof Connection)) throw new LuaError("Expected ':' not '.' calling member function Disconnect");
  c.disconnect();
  return [];
};

const MAX_DEPTH = 80;
let depth = 0;

export class Signal extends Host {
  conns: Connection[] = [];
  private waiting: Thread[] = [];
  constructor(
    readonly vm: VM,
    readonly name: string,
    /** Told when someone starts listening (remotes hand over what was queued). */
    private onListen?: (s: Signal) => void,
  ) {
    super();
  }
  get luaType() {
    return 'RBXScriptSignal';
  }
  toString() {
    return `Signal ${this.name}`;
  }
  get heard() {
    return this.conns.length > 0 || this.waiting.length > 0;
  }

  connect(fn: unknown, once = false): Connection {
    const c = new Connection(this, func(fn, 1, once ? 'Once' : 'Connect'), (this.vm.current?.owner as Owner | null) ?? null, once);
    // A copy, so a list being called right now doesn't change under it.
    this.conns = [...this.conns, c];
    this.onListen?.(this);
    return c;
  }
  /** For the runtime's own code. */
  on(fn: (...a: any[]) => void): Connection {
    const c = new Connection(this, null, null, false, fn);
    this.conns = [...this.conns, c];
    return c;
  }
  drop(c: Connection) {
    this.conns = this.conns.filter((x) => x !== c);
  }
  clear() {
    for (const c of this.conns) c.connected = false;
    this.conns = [];
  }

  fire(...args: unknown[]) {
    if (!this.heard || this.vm.stopped) return;
    if (depth >= MAX_DEPTH) throw new LuaError(`Maximum event re-entrancy depth exceeded for ${this.name}`);
    depth++;
    try {
      const wait = this.waiting;
      if (wait.length) {
        this.waiting = [];
        for (const th of wait) if (!(th.owner as Owner | null)?.dead) this.vm.run(th, args);
      }
      for (const c of this.conns) {
        if (!c.connected) continue;
        if (c.native) {
          c.native(...args);
          continue;
        }
        if (c.owner?.dead) {
          c.disconnect();
          continue;
        }
        if (c.once) c.disconnect();
        this.vm.run(this.vm.thread(c.fn, args, c.owner));
      }
    } finally {
      depth--;
    }
  }

  wait(): Yield {
    return new Yield((th) => {
      this.waiting.push(th);
      th.cancelWait = () => void (this.waiting = this.waiting.filter((x) => x !== th));
      this.onListen?.(this);
    });
  }

  luaIndex(key: unknown): unknown {
    const m = METHODS[key as string];
    if (m) return m;
    throw new LuaError(`${String(key)} is not a valid member of RBXScriptSignal`);
  }
}

const self = (s: unknown, n: string): Signal => {
  if (s instanceof Signal) return s;
  throw new LuaError(`Expected ':' not '.' calling member function ${n}`);
};
const METHODS: Record<string, NativeFn> = {
  Connect: (s, fn) => self(s, 'Connect').connect(fn),
  ConnectParallel: (s, fn) => self(s, 'ConnectParallel').connect(fn),
  Once: (s, fn) => self(s, 'Once').connect(fn, true),
  Wait: (s) => self(s, 'Wait').wait(),
};
METHODS.connect = METHODS.Connect;
METHODS.wait = METHODS.Wait;
