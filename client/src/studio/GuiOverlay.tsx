import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { editor, useDocVersion, useEditorUI } from './editor';
import { css, fontCss, layoutGui, textSize, type GuiBox } from './engine/guiLayout';

/** StarterGui preview drawn over the 3D viewport. Click to select, drag to move. */
export function GuiOverlay() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const version = useDocVersion();
  const show = useEditorUI((s) => s.showGui);
  const playing = useEditorUI((s) => s.playing);
  const selection = useEditorUI((s) => s.selection);
  const tool = useEditorUI((s) => s.tool);

  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const boxes = useMemo(() => (show && size.w ? layoutGui(editor.doc, size.w, size.h) : []), [version, size, show]);
  const interactive = !playing && tool === 'select';

  const startDrag = (e: React.PointerEvent, b: GuiBox) => {
    if (!interactive || e.button !== 0) return;
    e.stopPropagation();
    const ui = useEditorUI.getState();
    const id = b.inst.id;
    if (e.ctrlKey || e.shiftKey) {
      ui.select(ui.selection.includes(id) ? ui.selection.filter((x) => x !== id) : [...ui.selection, id]);
      return;
    }
    if (!ui.selection.includes(id)) ui.select([id]);
    const start = { x: e.clientX, y: e.clientY };
    const pos0 = (b.inst.p.Position as number[]).slice();
    const tx = editor.begin('Move UI');
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = Math.round(ev.clientX - start.x), dy = Math.round(ev.clientY - start.y);
      if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      moved = true;
      tx.set(id, 'Position', [pos0[0], pos0[1] + dx, pos0[2], pos0[3] + dy]);
      editor.preview([id]);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (moved) editor.commit(tx);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className="gui-overlay" ref={ref}>
      {boxes.map((b) => (
        <GuiElement key={b.inst.id} b={b} selected={selection.includes(b.inst.id)} interactive={interactive} onDown={startDrag} />
      ))}
    </div>
  );
}

function GuiElement({ b, selected, interactive, onDown }: { b: GuiBox; selected: boolean; interactive: boolean; onDown: (e: React.PointerEvent, b: GuiBox) => void }) {
  const i = b.inst;
  const p = i.p;
  const bgT = Number(p.BackgroundTransparency ?? 0);
  const bg = (p.BackgroundColor3 as number[]) ?? [1, 1, 1];
  const style: CSSProperties = {
    left: b.x,
    top: b.y,
    width: b.w,
    height: b.h,
    borderRadius: b.cornerPx,
    transform: p.Rotation ? `rotate(${p.Rotation}deg)` : undefined,
    pointerEvents: interactive ? 'auto' : 'none',
  };
  if (b.clip) {
    const cx = b.clip.x - b.x, cy = b.clip.y - b.y;
    style.clipPath = `inset(${Math.max(0, cy)}px ${Math.max(0, b.w - (cx + b.clip.w))}px ${Math.max(0, b.h - (cy + b.clip.h))}px ${Math.max(0, cx)}px)`;
  }
  if (bgT < 1) {
    if (b.gradient) {
      const c1 = bg.map((v, k) => v * b.gradient!.c1[k]);
      const c2 = bg.map((v, k) => v * b.gradient!.c2[k]);
      style.background = `linear-gradient(${90 + b.gradient.rotation}deg, ${css(c1, 1 - bgT)}, ${css(c2, 1 - bgT)})`;
    } else style.background = css(bg, 1 - bgT);
  }
  const isText = 'Text' in p;
  const shadows: string[] = [];
  if (Number(p.BorderSizePixel ?? 0) > 0 && bgT < 1) shadows.push(`inset 0 0 0 ${p.BorderSizePixel}px ${css((p.BorderColor3 as number[]) ?? [0, 0, 0])}`);
  if (b.stroke && b.stroke.transparency < 1 && !(isText && b.stroke.mode === 'Contextual')) shadows.push(`0 0 0 ${b.stroke.thickness}px ${css(b.stroke.color, 1 - b.stroke.transparency)}`);
  if (shadows.length) style.boxShadow = shadows.join(',');

  let text: ReactElement | null = null;
  if (isText) {
    const content = String(p.Text || (i.cls === 'TextBox' ? p.PlaceholderText ?? '' : ''));
    const size = textSize(i, b.inner);
    const xa = String(p.TextXAlignment ?? 'Center');
    const ya = String(p.TextYAlignment ?? 'Center');
    const tStyle: CSSProperties = {
      left: b.inner.x - b.x,
      top: b.inner.y - b.y,
      width: b.inner.w,
      height: b.inner.h,
      font: fontCss(i, size),
      lineHeight: 1.15,
      color: css((p.TextColor3 as number[]) ?? [0, 0, 0], (1 - Number(p.TextTransparency ?? 0)) * (i.cls === 'TextBox' && !p.Text ? 0.5 : 1)),
      justifyContent: xa === 'Left' ? 'flex-start' : xa === 'Right' ? 'flex-end' : 'center',
      alignItems: ya === 'Top' ? 'flex-start' : ya === 'Bottom' ? 'flex-end' : 'center',
      textAlign: xa === 'Left' ? 'left' : xa === 'Right' ? 'right' : 'center',
      whiteSpace: p.TextWrapped || p.TextScaled ? 'pre-wrap' : 'pre',
    };
    if (b.stroke && b.stroke.mode === 'Contextual' && b.stroke.transparency < 1) {
      tStyle.WebkitTextStroke = `${b.stroke.thickness * 2}px ${css(b.stroke.color, 1 - b.stroke.transparency)}`;
      tStyle.paintOrder = 'stroke fill';
    } else if (Number(p.TextStrokeTransparency ?? 1) < 1) {
      tStyle.WebkitTextStroke = `2px ${css((p.TextStrokeColor3 as number[]) ?? [0, 0, 0], 1 - Number(p.TextStrokeTransparency))}`;
      tStyle.paintOrder = 'stroke fill';
    }
    text = (
      <span className="gui-text" style={tStyle}>
        {p.RichText ? content.replace(/<[^>]+>/g, '') : content}
      </span>
    );
  }
  const isImage = i.cls === 'ImageLabel' || i.cls === 'ImageButton';
  const assetId = isImage ? String(p.Image ?? '').match(/(\d{3,})/)?.[1] : undefined;

  return (
    <div className={`gui-el${selected ? ' selected' : ''}`} style={style} onPointerDown={(e) => onDown(e, b)} title={`${i.name} [${i.cls}]`}>
      {isImage && (
        <div className="gui-image" style={{ opacity: 1 - Number(p.ImageTransparency ?? 0) }}>
          {assetId ? <img src={`https://www.roblox.com/asset-thumbnail/image?assetId=${assetId}&width=420&height=420&format=png`} alt="" onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} draggable={false} /> : null}
        </div>
      )}
      {text}
    </div>
  );
}
