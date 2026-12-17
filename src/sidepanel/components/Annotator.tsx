// FR-9, FR-10, FR-11: annotation canvas (blur, arrow, rectangle, freehand, text) with undo/redo.
// WCAG 2.5.7: arrow, rectangle and blur also work with two clicks (start point, end point), and annotations can be
// moved with the arrow keys after picking them from a list — no dragging needed.
import { SelectButton } from './Fields';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Arrow, Group, Image as KImage, Layer, Line, Rect, Stage, Text } from 'react-konva';
import type Konva from 'konva';
import { commit, initHistory, redo, undo, type History } from '../annotate/history';
import { loadImage, pixelatedCanvas } from '../annotate/flatten';
import {
  describeShape,
  normRect,
  shapeBounds,
  translateShape,
  type Shape,
  type Tool,
} from '../annotate/types';
import { Icon, type IconName } from './Icon';

type Action =
  | { type: 'commit'; shapes: Shape[] }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset'; shapes: Shape[] }
  | { type: 'replace'; shapes: Shape[] };
function reducer(h: History<Shape[]>, a: Action): History<Shape[]> {
  switch (a.type) {
    case 'commit':
      return commit(h, a.shapes);
    case 'undo':
      return undo(h);
    case 'redo':
      return redo(h);
    case 'reset':
      return initHistory(a.shapes);
    case 'replace': // live edit without a new undo step (a checkpoint is committed on focus)
      return { ...h, present: a.shapes };
  }
}

const TOOLS: { id: Tool; label: string; icon: IconName; help: string }[] = [
  {
    id: 'move',
    label: 'Move',
    icon: 'move',
    help: 'Drag any annotation to move it — or pick it below and use the arrow keys.',
  },
  {
    id: 'blur',
    label: 'Blur',
    icon: 'blur',
    help: 'Hide sensitive data. Blur is permanent in the uploaded image.',
  },
  { id: 'arrow', label: 'Arrow', icon: 'arrow', help: 'Drag, or click the start then the end point.' },
  { id: 'rect', label: 'Box', icon: 'rect', help: 'Drag, or click two opposite corners.' },
  { id: 'pen', label: 'Draw', icon: 'pen', help: 'Drag to draw freehand.' },
  {
    id: 'text',
    label: 'Text',
    icon: 'text',
    help: 'Click where the text should go, type it, then press Enter. Drag a label to move it.',
  },
];
const COLORS = [
  { hex: '#dc2626', name: 'Red' },
  { hex: '#f59e0b', name: 'Amber' },
  { hex: '#16a34a', name: 'Green' },
  { hex: '#2563eb', name: 'Blue' },
  { hex: '#111827', name: 'Black' },
];
const CLICK_TOOLS: Tool[] = ['arrow', 'rect', 'blur'];

export default function Annotator({
  src,
  initial,
  onChange,
}: {
  src: string;
  initial: Shape[];
  onChange: (s: Shape[]) => void;
}) {
  const [h, dispatch] = useReducer(reducer, initial, initHistory);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [pix, setPix] = useState<HTMLCanvasElement | null>(null);
  const [tool, setTool] = useState<Tool>('arrow');
  const [color, setColor] = useState(COLORS[0]!.hex);
  /** Text tool: where the inline input is open (image coordinates) and what's typed so far. */
  const [typing, setTyping] = useState<{ x: number; y: number; value: string } | null>(null);
  const [drawing, setDrawing] = useState<Shape | null>(null);
  const [anchored, setAnchored] = useState(false); // two-click mode: start point placed
  const [width, setWidth] = useState(360);
  const [announce, setAnnounce] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const first = useRef(true);

  useEffect(() => {
    let alive = true;
    void loadImage(src).then((i) => {
      if (!alive) return;
      setImg(i);
      setPix(pixelatedCanvas(i));
    });
    return () => {
      alive = false;
    };
  }, [src]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    onChange(h.present);
  }, [h.present, onChange]);

  const scale = img ? width / img.naturalWidth : 1;
  const strokeW = img ? Math.max(3, Math.round(img.naturalWidth / 250)) : 4;
  const fontSize = img ? Math.max(16, Math.round(img.naturalWidth / 55)) : 18;
  const toolLabel = TOOLS.find((t) => t.id === tool)!.label.toLowerCase();

  const pos = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    const p = e.target.getStage()!.getPointerPosition()!;
    return { x: p.x / scale, y: p.y / scale };
  };

  const selected = h.present.find((s) => s.id === selectedId) ?? null;
  const canDrag = (s: Shape) => tool === 'move' || (tool === 'text' && s.type === 'text');

  function moveShape(id: string, dx: number, dy: number) {
    if (!dx && !dy) return;
    dispatch({ type: 'commit', shapes: h.present.map((s) => (s.id === id ? translateShape(s, dx, dy) : s)) });
  }
  function updateShape(id: string, patch: Partial<Shape>, checkpoint = true) {
    const next = h.present.map((s) => (s.id === id ? ({ ...s, ...patch } as Shape) : s));
    dispatch({ type: checkpoint ? 'commit' : 'replace', shapes: next });
  }
  function removeShape(id: string) {
    const i = h.present.findIndex((s) => s.id === id);
    if (i < 0) return;
    dispatch({ type: 'commit', shapes: h.present.filter((s) => s.id !== id) });
    setSelectedId(null);
    setAnnounce(`${describeShape(h.present[i]!, i)} deleted. Press Ctrl+Z to undo.`);
  }
  /** The annotation (if any) under the pointer. */
  const hitId = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>): string | null => {
    const g = e.target.findAncestor('.ann', true) as Konva.Node | undefined;
    return (g?.getAttr('annId') as string | undefined) ?? null;
  };

  function add(s: Shape) {
    dispatch({ type: 'commit', shapes: [...h.present, s] });
    if (s.type === 'text') setSelectedId(s.id);
    setAnnounce(
      `${s.type === 'blur' ? 'Blur region' : s.type === 'pen' ? 'Drawing' : s.type === 'rect' ? 'Box' : s.type === 'arrow' ? 'Arrow' : 'Text label'} added. ${h.present.length + 1} annotation(s).`,
    );
  }

  function finish(s: Shape) {
    let out = s;
    if (out.type === 'rect' || out.type === 'blur') out = normRect(out);
    add(out);
    setDrawing(null);
    setAnchored(false);
  }

  function onDown(e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) {
    const { x, y } = pos(e);
    const hit = hitId(e);
    if (tool === 'move') {
      setSelectedId(hit);
      return;
    }
    if (tool === 'text' && hit && h.present.find((s) => s.id === hit)?.type === 'text') {
      setSelectedId(hit); // dragging an existing label, not placing a new one
      return;
    }
    if (anchored && drawing) {
      // Second click of the two-click alternative.
      if (drawing.type === 'arrow')
        finish({ ...drawing, points: [drawing.points[0], drawing.points[1], x, y] });
      else if (drawing.type === 'rect' || drawing.type === 'blur')
        finish({ ...drawing, w: x - drawing.x, h: y - drawing.y });
      return;
    }
    const id = crypto.randomUUID();
    if (tool === 'text') {
      // Keep focus in the text input (no blur): what was typed is kept, and the input moves to the new spot.
      e.evt.preventDefault();
      if (typing?.value.trim()) commitText(false);
      setSelectedId(null);
      setTyping({ x, y, value: '' });
      return;
    }
    if (tool === 'arrow') setDrawing({ id, type: 'arrow', points: [x, y, x, y], color, width: strokeW });
    else if (tool === 'rect') setDrawing({ id, type: 'rect', x, y, w: 0, h: 0, color, width: strokeW });
    else if (tool === 'blur') setDrawing({ id, type: 'blur', x, y, w: 0, h: 0 });
    else setDrawing({ id, type: 'pen', points: [x, y], color, width: strokeW });
  }
  function onMove(e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) {
    if (!drawing) return;
    const { x, y } = pos(e);
    if (drawing.type === 'arrow')
      setDrawing({ ...drawing, points: [drawing.points[0], drawing.points[1], x, y] });
    else if (drawing.type === 'rect' || drawing.type === 'blur')
      setDrawing({ ...drawing, w: x - drawing.x, h: y - drawing.y });
    else if (drawing.type === 'pen' && !anchored)
      setDrawing({ ...drawing, points: [...drawing.points, x, y] });
  }
  function onUp() {
    if (!drawing || anchored) return;
    const s: Shape = drawing.type === 'rect' || drawing.type === 'blur' ? normRect(drawing) : drawing;
    const tiny =
      ((s.type === 'rect' || s.type === 'blur') && (s.w < 4 || s.h < 4)) ||
      (s.type === 'arrow' && Math.hypot(s.points[2] - s.points[0], s.points[3] - s.points[1]) < 6) ||
      (s.type === 'pen' && s.points.length < 6);
    if (!tiny) return finish(s);
    if (CLICK_TOOLS.includes(s.type as Tool)) {
      setAnchored(true);
      setAnnounce(`Start point placed. Click the end point for the ${toolLabel}, or press Escape to cancel.`);
      return;
    }
    setDrawing(null);
  }
  function onLeave() {
    if (!anchored) onUp();
  }

  function commitText(refocus = true) {
    if (!typing) return;
    const text = typing.value.trim();
    if (text)
      add({ id: crypto.randomUUID(), type: 'text', x: typing.x, y: typing.y, text, color, size: fontSize });
    setTyping(null);
    if (refocus) setTimeout(() => wrap.current?.focus({ preventScroll: true }), 0);
  }

  function onKey(e: React.KeyboardEvent) {
    if (typing) return; // the inline text input handles its own keys
    // Keyboard alternative to clicking: Enter with the Text tool opens the input in the middle of the image.
    if (tool === 'text' && e.key === 'Enter' && img) {
      e.preventDefault();
      setTyping({ x: img.naturalWidth / 2 - fontSize * 2, y: img.naturalHeight / 2 - fontSize / 2, value: '' });
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    if (selected && arrows[e.key] && !mod) {
      e.preventDefault();
      const step = (img ? Math.max(2, Math.round(img.naturalWidth / 200)) : 5) * (e.shiftKey ? 5 : 1);
      const [ax, ay] = arrows[e.key]!;
      moveShape(selected.id, ax * step, ay * step);
      return;
    }
    if (selected && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      removeShape(selected.id);
      return;
    }
    if (e.key === 'Escape' && !drawing && selected) {
      setSelectedId(null);
      return;
    }
    if (e.key === 'Escape' && drawing) {
      e.preventDefault();
      setDrawing(null);
      setAnchored(false);
      setAnnounce('Cancelled.');
    } else if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      dispatch({ type: 'undo' });
      setAnnounce('Undone.');
    } else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      e.preventDefault();
      dispatch({ type: 'redo' });
      setAnnounce('Redone.');
    }
  }

  const shapes = useMemo(() => (drawing ? [...h.present, drawing] : h.present), [h.present, drawing]);
  const activeTool = TOOLS.find((t) => t.id === tool)!;

  return (
    <div className="space-y-2">
      <div
        className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface-2 p-1"
        role="toolbar"
        aria-label="Annotation tools"
      >
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            title={t.help}
            aria-pressed={tool === t.id}
            className={`btn btn-sm ${tool === t.id ? 'bg-ink text-on-ink hover:bg-ink-hover' : 'btn-ghost'}`}
            onClick={() => {
              setTool(t.id);
              setDrawing(null);
              setAnchored(false);
              if (t.id !== 'move' && t.id !== 'text') setSelectedId(null);
            }}
          >
            <Icon name={t.icon} />
            <span className={t.id === 'blur' ? '' : 'sr-only min-[400px]:not-sr-only'}>{t.label}</span>
          </button>
        ))}
        <span className="ml-auto flex">
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            disabled={!h.past.length}
            onClick={() => dispatch({ type: 'undo' })}
          >
            <Icon name="undo" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            aria-label="Redo"
            title="Redo (Ctrl+Y)"
            disabled={!h.future.length}
            onClick={() => dispatch({ type: 'redo' })}
          >
            <Icon name="redo" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            aria-label="Clear all annotations"
            title="Clear all"
            disabled={!h.present.length}
            onClick={() => {
              dispatch({ type: 'commit', shapes: [] });
              setAnnounce('All annotations cleared. Press Ctrl+Z to undo.');
            }}
          >
            <Icon name="trash" />
          </button>
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {(tool !== 'blur' && tool !== 'move') || (selected && 'color' in selected) ? (
          <fieldset className="flex items-center gap-1.5">
            <legend className="sr-only">Colour</legend>
            {COLORS.map((c) => (
              <label
                key={c.hex}
                className="relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-full"
                title={c.name}
              >
                <input
                  type="radio"
                  name="ann-color"
                  className="peer sr-only"
                  checked={color === c.hex}
                  onChange={() => {
                    setColor(c.hex);
                    if (selected && 'color' in selected) updateShape(selected.id, { color: c.hex });
                  }}
                  aria-label={c.name}
                />
                <span
                  className="h-5 w-5 rounded-full ring-1 ring-line-strong peer-checked:ring-2 peer-checked:ring-fg peer-checked:ring-offset-2 peer-checked:ring-offset-surface peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-focus"
                  style={{ background: c.hex }}
                  aria-hidden
                />
              </label>
            ))}
          </fieldset>
        ) : null}
      </div>
      <p className="hint" id="ann-help">
        {anchored ? 'Now click the end point (Esc to cancel).' : activeTool.help}
      </p>

      <div
        ref={wrap}
        tabIndex={0}
        role="application"
        aria-label="Screenshot annotation canvas"
        aria-describedby="ann-help ann-keys"
        onKeyDown={onKey}
        className="relative w-full overflow-hidden rounded-lg border border-line bg-surface-2"
        style={{ cursor: tool === 'move' ? 'grab' : tool === 'text' ? 'text' : 'crosshair' }}
      >
        <span id="ann-keys" className="sr-only">
          Ctrl+Z to undo, Ctrl+Y to redo, Escape to cancel. Arrow keys move the selected annotation, Delete
          removes it. {h.present.length} annotation(s).
        </span>
        {img ? (
          <Stage
            width={width}
            height={img.naturalHeight * scale}
            scaleX={scale}
            scaleY={scale}
            onMouseDown={onDown}
            onMouseMove={onMove}
            onMouseUp={onUp}
            onMouseLeave={onLeave}
            onTouchStart={onDown}
            onTouchMove={onMove}
            onTouchEnd={onUp}
          >
            <Layer listening={false}>
              <KImage image={img} />
            </Layer>
            <Layer listening={tool === 'move' || tool === 'text'}>
              {shapes.map((s) => (
                <Group
                  key={s.id}
                  name="ann"
                  annId={s.id}
                  draggable={canDrag(s) && s.id !== drawing?.id}
                  onDragStart={() => setSelectedId(s.id)}
                  onDragEnd={(e) => {
                    const n = e.target;
                    const dx = n.x();
                    const dy = n.y();
                    n.position({ x: 0, y: 0 });
                    moveShape(s.id, dx, dy);
                    setAnnounce(
                      `${describeShape(
                        s,
                        h.present.findIndex((x) => x.id === s.id),
                      )} moved.`,
                    );
                  }}
                >
                  {renderShape(s)}
                </Group>
              ))}
              {selected && (
                <Rect
                  {...(() => {
                    const b = shapeBounds(selected);
                    const pad = 6 / scale;
                    return { x: b.x - pad, y: b.y - pad, width: b.w + pad * 2, height: b.h + pad * 2 };
                  })()}
                  stroke="#2563eb"
                  strokeWidth={2 / scale}
                  dash={[6 / scale, 4 / scale]}
                  listening={false}
                />
              )}
            </Layer>
          </Stage>
        ) : (
          <p className="p-8 text-center text-sm text-fg-muted">Loading screenshot…</p>
        )}
        {typing && img && (
          <input
            autoFocus
            aria-label="Text on the screenshot"
            placeholder="Type, then Enter"
            value={typing.value}
            onChange={(e) => setTyping({ ...typing, value: e.target.value })}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                commitText();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setTyping(null);
                setAnnounce('Text cancelled.');
                setTimeout(() => wrap.current?.focus({ preventScroll: true }), 0);
              }
            }}
            onBlur={() => commitText(false)}
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute z-10 rounded-sm border-2 border-dashed bg-white/90 px-1 font-bold outline-none"
            style={{
              left: Math.min(typing.x * scale, Math.max(0, width - 180)),
              top: Math.max(0, typing.y * scale - 4),
              fontSize: Math.max(12, fontSize * scale),
              lineHeight: 1.2,
              color,
              borderColor: color,
              minWidth: 120,
              width: Math.max(120, (typing.value.length + 2) * fontSize * scale * 0.62),
              maxWidth: Math.max(140, width - typing.x * scale),
            }}
          />
        )}
      </div>
      {(tool === 'move' || (tool === 'text' && selected?.type === 'text')) && h.present.length > 0 && (
        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-line p-2">
          <div className="min-w-[140px] flex-1">
            <label htmlFor="ann-select" className="label">
              Selected annotation
            </label>
            <select
              id="ann-select"
              className="input"
              value={selectedId ?? ''}
              onChange={(e) => setSelectedId(e.target.value || null)}
            >
              <SelectButton />
              <option value="">None</option>
              {h.present.map((s, i) => (
                <option key={s.id} value={s.id}>
                  {describeShape(s, i)}
                </option>
              ))}
            </select>
          </div>
          {selected?.type === 'text' && (
            <div className="min-w-[140px] flex-1">
              <label htmlFor="ann-edit" className="label">
                Edit text
              </label>
              <input
                id="ann-edit"
                className="input"
                value={selected.text}
                onFocus={() => dispatch({ type: 'commit', shapes: h.present })}
                onChange={(e) => updateShape(selected.id, { text: e.target.value }, false)}
              />
            </div>
          )}
          {selected && (
            <div className="flex gap-1" role="group" aria-label="Move selected annotation">
              {(
                [
                  ['ArrowLeft', 'Move left', 'back'],
                  ['ArrowUp', 'Move up', 'up'],
                  ['ArrowDown', 'Move down', 'down'],
                  ['ArrowRight', 'Move right', 'back'],
                ] as const
              ).map(([k, lbl, icon]) => (
                <button
                  key={k}
                  type="button"
                  className="btn btn-secondary btn-icon btn-sm"
                  aria-label={lbl}
                  title={`${lbl} (arrow keys on the canvas; Shift = bigger steps)`}
                  onClick={() => {
                    const step = img ? Math.max(4, Math.round(img.naturalWidth / 100)) : 10;
                    const d = {
                      ArrowLeft: [-step, 0],
                      ArrowUp: [0, -step],
                      ArrowDown: [0, step],
                      ArrowRight: [step, 0],
                    }[k];
                    moveShape(selected.id, d[0]!, d[1]!);
                  }}
                >
                  <Icon name={icon} className={k === 'ArrowRight' ? 'h-4 w-4 rotate-180' : 'h-4 w-4'} />
                </button>
              ))}
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm text-danger"
                aria-label="Delete selected annotation"
                onClick={() => removeShape(selected.id)}
              >
                <Icon name="trash" />
              </button>
            </div>
          )}
        </div>
      )}

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </div>
  );

  function renderShape(s: Shape) {
    switch (s.type) {
      case 'blur': {
        const r = normRect(s);
        return (
          <Group clipX={r.x} clipY={r.y} clipWidth={r.w} clipHeight={r.h}>
            {pix && <KImage image={pix} />}
          </Group>
        );
      }
      case 'rect': {
        // While dragging up or to the left the width/height are negative, and Konva draws nothing for a negative
        // rounded rect — so always draw the normalised box. Square corners match the exported PNG.
        const r = normRect(s);
        return <Rect x={r.x} y={r.y} width={r.w} height={r.h} stroke={s.color} strokeWidth={s.width} />;
      }
      case 'arrow':
        return (
          <Arrow
            points={s.points}
            stroke={s.color}
            fill={s.color}
            strokeWidth={s.width}
            pointerLength={s.width * 4}
            pointerWidth={s.width * 4}
            lineCap="round"
          />
        );
      case 'pen':
        return (
          <Line
            points={s.points}
            stroke={s.color}
            strokeWidth={s.width}
            lineCap="round"
            lineJoin="round"
            tension={0.3}
          />
        );
      case 'text':
        return (
          <Group>
            <Rect
              x={s.x - s.size * 0.25}
              y={s.y - s.size * 0.25}
              width={s.text.length * s.size * 0.62 + s.size * 0.5}
              height={s.size * 1.5}
              fill="rgba(255,255,255,0.85)"
              cornerRadius={4}
            />
            <Text x={s.x} y={s.y} text={s.text} fontSize={s.size} fontStyle="bold" fill={s.color} />
          </Group>
        );
    }
  }
}
