"use client";

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";

// ---------- map data (public/maps/india-states.json) ----------
// State boundaries as SVG paths, already projected (Mercator) onto a width x height canvas.
// Source: DataMeet India community, CC BY 4.0. Matches the Survey of India political map.

interface MapState {
  code: string; // "MH", same codes as INDIAN_STATES
  name: string;
  d: string; // SVG path
  label: [number, number]; // a point inside the state
}

interface MapData {
  source: string;
  width: number;
  height: number;
  projection: { pad: number; lon0: number; lat1: number; k: number };
  states: MapState[];
}

let mapPromise: Promise<MapData> | null = null;
const loadMap = (): Promise<MapData> => {
  mapPromise ??= fetch("/maps/india-states.json").then((res) => {
    if (!res.ok) throw new Error("Couldn't load the India map");
    return res.json() as Promise<MapData>;
  });
  mapPromise.catch(() => {
    mapPromise = null; // try again next time
  });
  return mapPromise;
};

const rad = (deg: number) => (deg * Math.PI) / 180;
const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + rad(lat) / 2));
const project = (p: MapData["projection"], lng: number, lat: number): [number, number] => [
  p.pad + p.k * rad(lng - p.lon0),
  p.pad + p.k * (mercY(p.lat1) - mercY(lat)),
];

// ---------- props ----------

export type PinTone = "live" | "scheduled" | "due" | "done";

export interface MapPin {
  id: string;
  state: string; // state code, used when there are no coordinates
  lngLat?: [number, number];
  tone: PinTone;
  title: string;
  subtitle?: string;
}

interface Props {
  values: Record<string, number>; // shading per state code
  valueLabel: (value: number) => string; // "3 events", "12 campuses"
  pins: MapPin[];
  selectedId?: string | null;
  onSelectPin?: (id: string) => void;
  focusState?: string | null; // show only this state, enlarged
  onStateClick?: (code: string) => void;
  onShowAll?: () => void;
}

// Every state and union territory on the map, A to Z (codes match INDIAN_STATES where both have them)
export const MAP_STATES: { code: string; name: string }[] = [
  { code: "AN", name: "Andaman & Nicobar Islands" },
  { code: "AP", name: "Andhra Pradesh" },
  { code: "AR", name: "Arunachal Pradesh" },
  { code: "AS", name: "Assam" },
  { code: "BR", name: "Bihar" },
  { code: "CH", name: "Chandigarh" },
  { code: "CT", name: "Chhattisgarh" },
  { code: "DH", name: "Dadra & Nagar Haveli and Daman & Diu" },
  { code: "DL", name: "Delhi" },
  { code: "GA", name: "Goa" },
  { code: "GJ", name: "Gujarat" },
  { code: "HR", name: "Haryana" },
  { code: "HP", name: "Himachal Pradesh" },
  { code: "JK", name: "Jammu & Kashmir" },
  { code: "JH", name: "Jharkhand" },
  { code: "KA", name: "Karnataka" },
  { code: "KL", name: "Kerala" },
  { code: "LA", name: "Ladakh" },
  { code: "LD", name: "Lakshadweep" },
  { code: "MP", name: "Madhya Pradesh" },
  { code: "MH", name: "Maharashtra" },
  { code: "MN", name: "Manipur" },
  { code: "ML", name: "Meghalaya" },
  { code: "MZ", name: "Mizoram" },
  { code: "NL", name: "Nagaland" },
  { code: "OR", name: "Odisha" },
  { code: "PY", name: "Puducherry" },
  { code: "PB", name: "Punjab" },
  { code: "RJ", name: "Rajasthan" },
  { code: "SK", name: "Sikkim" },
  { code: "TN", name: "Tamil Nadu" },
  { code: "TS", name: "Telangana" },
  { code: "TR", name: "Tripura" },
  { code: "UP", name: "Uttar Pradesh" },
  { code: "UK", name: "Uttarakhand" },
  { code: "WB", name: "West Bengal" },
];

// Bounding box of an SVG path made of absolute "M x,y L x,y ... Z" commands
const pathBox = (d: string): [number, number, number, number] => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const m of d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)) {
    const x = Number(m[1]), y = Number(m[2]);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX - minX, maxY - minY];
};

const PIN_COLORS: Record<PinTone, string> = {
  live: "#ff1e1e",
  scheduled: "#60a5fa",
  due: "#fbbf24",
  done: "#34d399",
};

type ViewBox = [number, number, number, number];

export default function IndiaMap({ values, valueLabel, pins, selectedId, onSelectPin, focusState, onStateClick, onShowAll }: Props) {
  const [map, setMap] = useState<MapData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [hover, setHover] = useState<{ x: number; y: number; maxX: number; title: string; subtitle?: string; view: string } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    loadMap()
      .then((data) => {
        if (alive) setMap(data);
      })
      .catch((err: unknown) => {
        if (alive) setLoadError(err instanceof Error ? err.message : "Couldn't load the India map");
      });
    return () => {
      alive = false;
    };
  }, []);

  if (loadError) return <p className="p-6 text-sm text-red-400">{loadError}</p>;
  if (!map) return <div className="aspect-[1000/1133] w-full animate-pulse rounded-lg bg-raised/40 lg:aspect-auto lg:h-full" />;

  // All India, or just the chosen state with some space around it
  const focus = focusState ? map.states.find((st) => st.code === focusState) ?? null : null;
  let vb: ViewBox = [0, 0, map.width, map.height];
  if (focus) {
    const [x, y, w, h] = pathBox(focus.d);
    const pad = Math.max(w, h) * 0.08;
    const vw = Math.max(w, 6) + pad * 2; // tiny UTs like Chandigarh fill the view too
    const vh = Math.max(h, 6) + pad * 2;
    vb = [x + w / 2 - vw / 2, y + h / 2 - vh / 2, vw, vh];
  }
  // Keeps pins and lines the same size on screen however far we zoom in
  const scale = Math.max(vb[2] / map.width, vb[3] / map.height);
  const visibleStates = focus ? [focus] : map.states;
  const visiblePins = focus ? pins.filter((pin) => pin.state === focus.code) : pins;

  const max = Math.max(1, ...Object.values(values));
  const fillFor = (code: string) => {
    const v = values[code] ?? 0;
    if (v <= 0) return "#18181b";
    const strength = 0.18 + 0.6 * Math.sqrt(v / max);
    return `rgba(229, 9, 20, ${strength.toFixed(2)})`;
  };

  // Pins without GPS sit around the state's label point, in a small spiral
  const byState = new Map<string, number>();
  const placed = visiblePins.map((pin) => {
    if (pin.lngLat) return { pin, xy: project(map.projection, pin.lngLat[0], pin.lngLat[1]), approx: false };
    const state = map.states.find((s) => s.code === pin.state);
    const n = byState.get(pin.state) ?? 0;
    byState.set(pin.state, n + 1);
    const [lx, ly] = state?.label ?? [map.width / 2, map.height / 2];
    const angle = n * 2.39996; // golden angle
    const r = 11 * Math.sqrt(n);
    return { pin, xy: [lx + r * Math.cos(angle), ly + r * Math.sin(angle)] as [number, number], approx: true };
  });
  // Live pins on top, the selected pin above everything
  placed.sort((a, b) => Number(a.pin.tone === "live") - Number(b.pin.tone === "live") || Number(a.pin.id === selectedId) - Number(b.pin.id === selectedId));

  const showTip = (e: ReactMouseEvent, title: string, subtitle?: string) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    setHover({ x: e.clientX - rect.left, y: e.clientY - rect.top, maxX: rect.width - 250, title, view: focusState ?? "", ...(subtitle ? { subtitle } : {}) });
  };

  return (
    // On large screens the map fills the height it's given (the page fits one screen); below that it sizes by width
    <div ref={wrapRef} className="relative flex flex-col lg:h-full lg:min-h-0" onMouseLeave={() => setHover(null)}>
      <svg viewBox={vb.join(" ")} className="block h-auto w-full select-none lg:min-h-0 lg:flex-1" role="img" aria-label="Map of India">
        <g>
          {visibleStates.map((s) => (
            <path
              key={s.code}
              d={s.d}
              fill={fillFor(s.code)}
              stroke={focus ? "#71717a" : "#3f3f46"}
              strokeWidth={(focus ? 1.4 : 0.8) * scale}
              strokeLinejoin="round"
              className={`transition-[fill] ${focus ? "" : "cursor-pointer hover:brightness-150"}`}
              onClick={() => {
                if (focus) return;
                setHover(null);
                onStateClick?.(s.code);
              }}
              onMouseMove={(e) => showTip(e, s.name, valueLabel(values[s.code] ?? 0))}
            />
          ))}
        </g>
        <g>
          {placed.map(({ pin, xy: [x, y], approx }) => {
            const selected = pin.id === selectedId;
            const r = 9 * scale;
            const color = PIN_COLORS[pin.tone];
            return (
              <g
                key={pin.id}
                role="button"
                tabIndex={0}
                aria-label={`${pin.title}${pin.subtitle ? `, ${pin.subtitle}` : ""}`}
                className="cursor-pointer outline-none"
                onClick={() => onSelectPin?.(pin.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectPin?.(pin.id);
                  }
                }}
                onMouseMove={(e) => {
                  e.stopPropagation();
                  showTip(e, pin.title, `${pin.subtitle ?? ""}${approx ? " • approx. location (no GPS on campus)" : ""}`);
                }}
              >
                {pin.tone === "live" && (
                  <circle cx={x} cy={y} r={r} fill={color} opacity={0.5}>
                    <animate attributeName="r" values={`${r};${r * 3}`} dur="1.6s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.5;0" dur="1.6s" repeatCount="indefinite" />
                  </circle>
                )}
                {selected && <circle cx={x} cy={y} r={r * 1.9} fill="none" stroke="#f5f5f7" strokeWidth={2 * scale} />}
                <circle
                  cx={x}
                  cy={y}
                  r={r}
                  fill={approx ? "#0a0a0a" : color}
                  stroke={approx ? color : "#0a0a0a"}
                  strokeWidth={(approx ? 2.5 : 1.5) * scale}
                />
              </g>
            );
          })}
        </g>
      </svg>

      {focus && (
        <p className="pointer-events-none absolute left-1 top-1 text-sm font-bold text-text">
          {focus.name}
          <span className="block text-xs font-normal text-muted">{valueLabel(values[focus.code] ?? 0)}</span>
        </p>
      )}
      {focus && onShowAll && (
        <button
          type="button"
          onClick={onShowAll}
          className="absolute right-1 top-1 rounded-md border border-line bg-panel/90 px-2.5 py-1.5 text-xs font-semibold text-text hover:bg-raised"
        >
          Show all India
        </button>
      )}

      {/* A tooltip from before the view changed (e.g. a state picked in the dropdown) isn't shown */}
      {hover && hover.view === (focusState ?? "") && (
        <div
          className="pointer-events-none absolute z-10 max-w-[240px] rounded-lg border border-line bg-panel/95 px-3 py-2 text-xs shadow-xl"
          style={{ left: Math.max(0, Math.min(hover.x + 14, hover.maxX)), top: hover.y + 14 }}
        >
          <p className="font-semibold text-text">{hover.title}</p>
          {hover.subtitle && <p className="text-muted">{hover.subtitle}</p>}
        </div>
      )}

      <p className="mt-1 shrink-0 text-[10px] text-zinc-600">
        Boundaries: DataMeet India community, CC BY 4.0 (simplified).{focus ? "" : " Click a state to see it on its own."}
      </p>
    </div>
  );
}
