// A team member's round face (the HUD roster, chat and the home screen). No three.js here.

import { agentDef, type AgentId } from '@shared/agents';

export function BotFace({ id, size = 34, status }: { id: AgentId; size?: number; status?: string }) {
  const a = agentDef(id);
  return (
    <span className={`bot-face ${status ?? ''}`} style={{ width: size, height: size, ['--c' as string]: a.color }} title={`${a.name} · ${a.role}`}>
      <svg viewBox="0 0 32 32" width={size * 0.72} height={size * 0.72} aria-hidden="true">
        <rect x="5" y="7" width="22" height="18" rx="8" fill="#fff" />
        <rect x="8" y="11" width="16" height="9" rx="4.5" fill="#1b2130" />
        <circle cx="12.5" cy="15.5" r="2" fill={a.color} />
        <circle cx="19.5" cy="15.5" r="2" fill={a.color} />
        <rect x="15" y="2" width="2" height="5" rx="1" fill="#fff" />
        <circle cx="16" cy="2.5" r="2" fill={a.color} />
      </svg>
    </span>
  );
}
