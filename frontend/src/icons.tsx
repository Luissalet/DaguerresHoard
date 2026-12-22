// The family's line icons, one stroke on a 16-pixel grid. A name that is not here is a mistake the compiler catches.
const LINES = {
  photos: "M2.5 3.5h11v9h-11zM2.5 10.500l3-3 3 3 2-2 3 3", search: "M7 2.500a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9M10.3 10.300l3.2 3.2", time: "M2.5 4h11v9.500h-11zM2.5 7h11M5.5 2.500V4M10.5 2.500V4",
  place: "M8 14s4.5-4.2 4.5-7.500a4.5 4.5 0 0 0-9 0C3.5 9.8 8 14 8 14ZM8 5v3", album: "M4.5 2.500h9v9h-9zM2.5 5v8.500H11", board: "M2.5 3h11v7h-11zM5 13h6M8 10v3", video: "M2.5 4h7.500v8H2.500zM10 7l3.5-2v6L10 9",
  copies: "M5.5 2.500h8v8h-8zM5.5 5.500h-3v8h8v-3", eye: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8ZM8 6.300v3.4", settings: "M3 4.500h6M12 4.500h1M3 11.500h1M7 11.500h6M9 3v3M4 10v3",
  more: "M3.5 8h.1M8 8h.1M12.5 8h.1", x: "M4.5 4.500l7 7M11.5 4.500l-7 7", check: "M3.5 8.500l3 3 6-6.5", left: "M10 3.5 5.5 8l4.5 4.5", right: "M6 3.5 10.5 8 6 12.5", plus: "M8 3.500v9M3.5 8h9", minus: "M3.5 8h9",
  back: "M7 3.5 2.5 8 7 12.500M2.5 8h11", turn: "M13 8a5 5 0 1 1-1.5-3.500M13 2.500v3h-3", crop: "M4.5 1.500v10h10M1.5 4.500h10v10", split: "M8 2v12M2.5 4h3M2.5 8h3M2.5 12h3M10.5 4h3M10.5 8h3M10.5 12h3", undo: "M5.5 3 2.5 6l3 3M2.5 6h7a3.5 3.5 0 0 1 0 7H6",
  redo: "M10.5 3l3 3-3 3M13.5 6h-7a3.5 3.5 0 0 0 0 7H10", down: "M8 2.500v8M4.5 7.5 8 11l3.5-3.500M3 13.500h10", folder: "M2 4h4l1.5 1.500H14V13H2z", play: "M5 3.5 12.5 8 5 12.500z", pause: "M5.5 3.500v9M10.5 3.500v9",
  up: "M8 13V3.5M4 7.500l4-4 4 4", below: "M8 3v9.500M4 8.500l4 4 4-4",
  star: "M8 2.300l1.7 3.6 3.9.500-2.9 2.7.700 3.900L8 11.1 4.6 13l.700-3.900L2.4 6.400l3.9-.500z",
} as const;
export type IconName = keyof typeof LINES;

export default function Icon({ name, filled = false }: { name: IconName; filled?: boolean }) {
  return <svg className="h-ic" viewBox="0 0 16 16" aria-hidden="true"><path d={LINES[name]} fill={filled ? "currentColor" : undefined} strokeWidth={name === "more" ? 2.2 : undefined} /></svg>;
}
