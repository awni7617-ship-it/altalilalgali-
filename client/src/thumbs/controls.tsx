// Small form controls for the thumbnail designer's panels.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Paint, Shadow, Stroke } from '@shared/thumbs';

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="tf-field" title={hint}>
      <span className="tf-label">{label}</span>
      <span className="tf-control">{children}</span>
    </label>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 0.01,
  onChange,
  format,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  hint?: string;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <label className="tf-slider" title={hint}>
      <span className="tf-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ ['--pct' as string]: `${Math.max(0, Math.min(100, pct))}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <span className="tf-val">{format ? format(value) : Math.round(value * 100) / 100}</span>
    </label>
  );
}

/** A color swatch with the browser's color picker (alpha colors show as solid). */
export function ColorInput({ value, onChange, title }: { value: string; onChange: (v: string) => void; title?: string }) {
  const hex = toHex(value);
  return (
    <span className="tf-color" title={title ?? value} style={{ background: value }}>
      <input type="color" value={hex} onChange={(e) => onChange(withAlphaOf(value, e.target.value))} />
    </span>
  );
}

/** "#rgb", "#rrggbb", "rgba(…)" → "#rrggbb" for <input type=color>. */
export function toHex(c: string): string {
  const s = c.trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{8}$/i.test(s)) return s.slice(0, 7).toLowerCase();
  if (/^#[0-9a-f]{3,4}$/i.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  const m = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(s);
  if (m) return `#${[m[1], m[2], m[3]].map((v) => Math.max(0, Math.min(255, +v)).toString(16).padStart(2, '0')).join('')}`;
  return '#000000';
}

/** Keep the alpha of an rgba() color when a new hex color is picked. */
function withAlphaOf(prev: string, hex: string): string {
  const m = /rgba\([^)]*,\s*([\d.]+)\s*\)/i.exec(prev);
  if (!m) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${m[1]})`;
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button type="button" className={`tf-toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)} aria-pressed={on}>
      <span className="tf-knob" />
      {label && <span>{label}</span>}
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="tf-seg">
      {options.map((o) => (
        <button type="button" key={o.id} className={o.id === value ? 'on' : ''} title={o.title} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Solid color or a two-color gradient. */
export function PaintInput({ value, onChange }: { value: Paint; onChange: (p: Paint) => void }) {
  const grad = typeof value !== 'string';
  return (
    <div className="tf-paint">
      <Segmented
        value={grad ? 'grad' : 'solid'}
        options={[
          { id: 'solid', label: 'Solid' },
          { id: 'grad', label: 'Gradient' },
        ]}
        onChange={(v) => {
          if (v === 'solid' && grad) onChange(value.from);
          if (v === 'grad' && !grad) onChange({ from: value, to: shade(value, -0.35), angle: 180 });
        }}
      />
      {grad ? (
        <span className="tf-swatches">
          <ColorInput value={value.from} onChange={(c) => onChange({ ...value, from: c })} title="Top" />
          <span className="tf-arrow">→</span>
          <ColorInput value={value.to} onChange={(c) => onChange({ ...value, to: c })} title="Bottom" />
          <button type="button" className="tf-mini" title="Swap" onClick={() => onChange({ ...value, from: value.to, to: value.from })}>
            ⇅
          </button>
        </span>
      ) : (
        <ColorInput value={value} onChange={onChange} />
      )}
    </div>
  );
}

/** Lighten (amount > 0) or darken a color. */
export function shade(c: string, amount: number): string {
  const n = parseInt(toHex(c).slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(amount >= 0 ? v + (255 - v) * amount : v * (1 + amount)));
  return `#${ch.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('')}`;
}

export function StrokeInput({ value, onChange, max = 0.3, label = 'Outline' }: { value?: Stroke; onChange: (s?: Stroke) => void; max?: number; label?: string }) {
  return (
    <div className="tf-group">
      <div className="tf-group-head">
        <Toggle on={!!value} onChange={(on) => onChange(on ? { color: '#111111', width: Math.min(max, 0.1) } : undefined)} label={label} />
        {value && <ColorInput value={value.color} onChange={(color) => onChange({ ...value, color })} />}
      </div>
      {value && <Slider label="Thickness" value={value.width} min={0.01} max={max} step={0.005} onChange={(width) => onChange({ ...value, width })} format={(v) => `${Math.round(v * 100)}`} />}
    </div>
  );
}

export function ShadowInput({ value, onChange }: { value?: Shadow; onChange: (s?: Shadow) => void }) {
  return (
    <div className="tf-group">
      <div className="tf-group-head">
        <Toggle on={!!value} onChange={(on) => onChange(on ? { color: 'rgba(0,0,0,0.55)', blur: 0.25, dx: 0, dy: 0.1 } : undefined)} label="Shadow" />
        {value && <ColorInput value={value.color} onChange={(color) => onChange({ ...value, color })} />}
      </div>
      {value && (
        <>
          <Slider label="Softness" value={value.blur} min={0} max={1} onChange={(blur) => onChange({ ...value, blur })} format={(v) => `${Math.round(v * 100)}`} />
          <Slider label="Drop" value={value.dy} min={-0.5} max={0.5} onChange={(dy) => onChange({ ...value, dy })} format={(v) => `${Math.round(v * 100)}`} />
          <Slider label="Side" value={value.dx} min={-0.5} max={0.5} onChange={(dx) => onChange({ ...value, dx })} format={(v) => `${Math.round(v * 100)}`} />
        </>
      )}
    </div>
  );
}

/** A button that opens a small menu. */
export function MenuButton({ label, className, items, title }: { label: ReactNode; className?: string; title?: string; items: { label: ReactNode; onClick: () => void; hint?: string }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', h);
    return () => window.removeEventListener('pointerdown', h);
  }, [open]);
  return (
    <div className="tf-menu-wrap" ref={ref}>
      <button type="button" className={className ?? 'th-tool'} title={title} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && (
        <div className="tf-menu">
          {items.map((it, i) => (
            <button
              type="button"
              key={i}
              title={it.hint}
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
