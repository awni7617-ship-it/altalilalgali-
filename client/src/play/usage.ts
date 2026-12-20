// How much of your Claude plan is left, for the card on the left of the Play view.
// The self-hosted app reads the real numbers Claude Code reports after each answer (5-hour and
// weekly windows, with reset times). The artifact can only tell when a limit is hit.

import { create } from 'zustand';
import { api, type UsageInfo, type UsageWindow } from '../api';
import { onAIEvent } from '../studio/editor';

export const WINDOW_LABEL: Record<string, string> = {
  five_hour: '5-hour',
  seven_day: 'Weekly',
  seven_day_opus: 'Weekly (Opus)',
  seven_day_sonnet: 'Weekly (Sonnet)',
  seven_day_overage_included: 'Weekly (extra)',
  overage: 'Extra usage',
};
const ORDER = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet', 'seven_day_overage_included', 'overage'];

export interface UsageRow {
  key: string;
  label: string;
  /** 0..1 left, when Claude said how much is used. */
  left?: number;
  status: string;
  resetsAt?: number;
}

export const useUsage = create<{ info: UsageInfo | null; loading: boolean }>(() => ({ info: null, loading: false }));

export function usageRows(info: UsageInfo | null): UsageRow[] {
  if (!info) return [];
  return Object.entries(info.windows)
    .sort(([a], [b]) => (ORDER.indexOf(a) + 99) % 99 - (ORDER.indexOf(b) + 99) % 99)
    .map(([key, w]: [string, UsageWindow]) => ({
      key,
      label: WINDOW_LABEL[key] ?? key.replace(/_/g, ' '),
      left: typeof w.utilization === 'number' ? Math.max(0, Math.min(1, 1 - w.utilization)) : w.status === 'rejected' ? 0 : undefined,
      status: w.status,
      resetsAt: w.resetsAt,
    }));
}

/** The main number: the window closest to running out. */
export function headline(info: UsageInfo | null): { left?: number; status: 'ok' | 'warn' | 'out' | 'unknown'; row?: UsageRow } {
  const rows = usageRows(info);
  if (!rows.length) return { status: 'unknown' };
  const out = rows.find((r) => r.status === 'rejected');
  if (out) return { left: 0, status: 'out', row: out };
  const known = rows.filter((r) => r.left !== undefined).sort((a, b) => a.left! - b.left!);
  const row = known[0] ?? rows[0];
  const warn = rows.some((r) => r.status === 'allowed_warning') || (row.left !== undefined && row.left < 0.2);
  return { left: row.left, status: warn ? 'warn' : 'ok', row };
}

export function resetText(at?: number): string {
  if (!at) return '';
  const ms = at * (at < 1e12 ? 1000 : 1) - Date.now();
  if (ms <= 0) return 'resetting now';
  const h = Math.floor(ms / 3600_000);
  const m = Math.round((ms % 3600_000) / 60_000);
  if (h >= 24) {
    const d = new Date(at * (at < 1e12 ? 1000 : 1));
    return `resets ${d.toLocaleDateString([], { weekday: 'short' })} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  }
  return h ? `resets in ${h}h ${m}m` : `resets in ${Math.max(1, m)}m`;
}

let timer: ReturnType<typeof setTimeout> | undefined;
export async function refreshUsage() {
  useUsage.setState({ loading: true });
  try {
    useUsage.setState({ info: await api.usage(), loading: false });
  } catch {
    useUsage.setState({ loading: false });
  }
}

let started = false;
/** Keep the numbers fresh: after each answer, and every minute (reset times count down). */
export function watchUsage() {
  if (started) return;
  started = true;
  void refreshUsage();
  onAIEvent((ev) => {
    if (ev.kind === 'limits' || ev.kind === 'done') {
      clearTimeout(timer);
      timer = setTimeout(() => void refreshUsage(), ev.kind === 'done' ? 400 : 1200);
    }
  });
  setInterval(() => void refreshUsage(), 60_000);
}
