import { useEffect, useState, type CSSProperties } from "react";
import { api, errorText } from "../api";
import Menu from "../components/Menu";
import PhotoExposure from "../components/PhotoExposure";
import { toast } from "../family";
import Icon from "../icons";
import type { Dict, Lang } from "../i18n";
import { copiedDevelop, copyDevelop } from "./clipboard";
import { framed } from "./CropFrame";
import type { Change, Proposed } from "./proposals";
import { GROUPS, patched, settingOf, show, turned, WHOLE_FRAME, withCrop, withSetting, type Crop, type Recipe, type Setting } from "./recipe";
import type { Develop } from "./useDevelop";

export type Bins = [Uint32Array, Uint32Array, Uint32Array];

function Histogram({ bins, es }: { bins: Bins | null; es: boolean }) {
  if (!bins) return <div className="histograma" />;
  const inner = bins.flatMap(channel => [...channel.slice(2, 254)]), peak = Math.max(1, ...inner);
  const path = (channel: Uint32Array) => `M0 60${[...channel].map((n, i) => `L${i} ${(60 - Math.min(1, Math.sqrt(n / peak)) * 58).toFixed(1)}`).join("")}L255 60Z`;
  const total = bins[0].reduce((sum, n) => sum + n, 0) || 1;
  const cut = (level: number) => Math.max(...bins.map(channel => channel[level])) / total;
  const text = (part: number, name: string) => part > 0.004 && <span>{name} {Math.round(part * 100) || "<1"} %</span>;
  return <div className="histograma" data-look="data">
    <svg viewBox="0 0 255 60" preserveAspectRatio="none" role="img" aria-label={es ? "Histograma" : "Histogram"}>{bins.map((channel, i) => <path key={i} className={"rgb"[i]} d={path(channel)} />)}</svg>
    <div>{text(cut(0), es ? "Negro sin detalle" : "Black without detail")}<i />{text(cut(255), es ? "Quemado" : "Burnt out")}</div>
  </div>;
}

function Row({ setting, value, lang, change, onChange, onSettle, proposed }: {
  setting: Setting; value: number | undefined; lang: Lang; change?: Change; proposed: Proposed;
  onChange: (value: number, step: boolean) => void; onSettle: () => void;
}) {
  const now = value ?? setting.rest, es = lang === "es";
  const [typed, setTyped] = useState<string | null>(null);
  const share = (v: number) => (Math.min(setting.high, Math.max(setting.low, v)) - setting.low) / (setting.high - setting.low);
  const commit = () => {
    if (typed === null) return;
    const number = Number(typed.replace(",", ".").replace("−", "-"));
    setTyped(null);
    if (typed.trim() !== "" && Number.isFinite(number)) onChange(Math.min(setting.key === "temperature" ? 50000 : setting.high, Math.max(setting.key === "temperature" ? 2000 : setting.low, number)), true);
  };
  return <div className="ajuste" data-hecho={value !== undefined || undefined} aria-selected={change ? proposed.current === change.id : undefined}>
    <button type="button" className="nombre" title={es ? "Doble clic: dejarlo como estaba" : "Double click: back to rest"} tabIndex={-1} onDoubleClick={() => onChange(setting.rest, true)}>{setting[lang]}</button>
    <span className="pista" style={{ "--v": share(now), "--c": share(setting.rest), ...(change && typeof change.after === "number" ? { "--p": share(change.after) } : {}) } as CSSProperties} data-propone={change ? "" : undefined}>
      <input type="range" className="h-des" min={setting.low} max={setting.high} step={setting.step} value={Math.min(setting.high, Math.max(setting.low, now))} aria-label={setting[lang]}
        onChange={event => onChange(Number(event.target.value), false)} onPointerUp={onSettle} onKeyUp={onSettle} onDoubleClick={() => onChange(setting.rest, true)} />
    </span>
    <input className="h-campo valor" inputMode="decimal" aria-label={`${setting[lang]}, ${es ? "valor" : "value"}`} value={typed ?? show(setting.key, value === undefined && setting.key !== "temperature" ? 0 : now, lang)}
      onFocus={event => { setTyped(String(now)); const field = event.currentTarget; requestAnimationFrame(() => field.select()); }} onChange={event => setTyped(event.target.value)} onBlur={commit}
      onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { setTyped(null); event.stopPropagation(); requestAnimationFrame(() => (event.target as HTMLElement).blur()); } }} />
    {change && <Decision change={change} proposed={proposed} lang={lang} />}
  </div>;
}

/** One proposed change where it belongs: what it would be, and keep or discard. */
export function Decision({ change, proposed, lang, children }: { change: Change; proposed: Proposed; lang: Lang; children?: React.ReactNode }) {
  const es = lang === "es", key = change.path.split("/")[1] ?? change.path;
  return <div className="propone" data-change={change.id} onClick={() => proposed.select(change.id)}>
    <span className="h-crece" title={change.reason}>{children ?? <>{es ? "Propone " : "Proposed "}<b>{change.op === "delete" ? show(key, settingOf(key)?.rest, lang) : show(key, change.after, lang)}</b></>}</span>
    {change.status === "stale" && <small>{es ? "Lo cambiaste después" : "You changed it since"}</small>}
    <button type="button" className="h-btn h-btn-0 h-btn-s" onClick={event => { event.stopPropagation(); proposed.discard([change.id]); }}>{es ? "Descartar" : "Discard"}</button>
    {change.status !== "stale" && <button type="button" className="h-btn h-btn-s" onClick={event => { event.stopPropagation(); proposed.keep([change.id]); }}>{es ? "Conservar" : "Keep"}</button>}
  </div>;
}

export const RATIOS: { id: string; es: string; en: string; of: (w: number, h: number) => number | null }[] = [
  { id: "free", es: "Libre", en: "Free", of: () => null },
  { id: "photo", es: "Como la foto", en: "As the photo", of: (w, h) => w / h },
  { id: "1:1", es: "1:1", en: "1:1", of: () => 1 }, { id: "4:5", es: "4:5", en: "4:5", of: () => 4 / 5 }, { id: "3:2", es: "3:2", en: "3:2", of: () => 3 / 2 },
  { id: "2:3", es: "2:3", en: "2:3", of: () => 2 / 3 }, { id: "4:3", es: "4:3", en: "4:3", of: () => 4 / 3 }, { id: "16:9", es: "16:9", en: "16:9", of: () => 16 / 9 }, { id: "9:16", es: "9:16", en: "9:16", of: () => 9 / 16 },
];

export default function DevelopPanel({ photoId, stored, size, develop, proposed, bins, t, lang, comparing, onCompare, onOriginal, cropping, onCropping, ratioId, onRatio }: {
  photoId: string;
  /** The orientation written in the file. */
  stored: number;
  /** Width and height of the upright photo. */
  size: [number, number];
  develop: Develop;
  proposed: Proposed;
  bins: Bins | null;
  t: Dict;
  lang: Lang;
  comparing: boolean;
  onCompare: (on: boolean) => void;
  onOriginal: (on: boolean) => void;
  cropping: boolean;
  onCropping: (on: boolean) => void;
  ratioId: string;
  onRatio: (id: string) => void;
}) {
  const es = lang === "es";
  const { recipe, change, settle } = develop;
  const [measuring, setMeasuring] = useState(false);
  const [copied, setCopied] = useState(() => !!copiedDevelop());
  const touched = Object.keys(recipe).length > 0;
  const of = (key: string) => proposed.waiting.find(item => item.path === `recipe/${key}`);
  const framing = proposed.waiting.filter(item => item.path.startsWith("recipe/crop") || item.path === "recipe/orientation");
  const crop: Crop = { ...WHOLE_FRAME, ...recipe.crop };
  useEffect(() => { if (!cropping) onRatio("free"); }, [cropping]); // eslint-disable-line react-hooks/exhaustive-deps

  async function automatic() {
    setMeasuring(true);
    try {
      const suggestion = await api.developSuggestion(photoId);
      change(suggestion as Recipe);
    } catch (failure) { toast(errorText(failure)); } finally { setMeasuring(false); }
  }
  function pickRatio(id: string) {
    onRatio(id);
    const ratio = RATIOS.find(item => item.id === id)!.of(...size);
    if (ratio) change(withCrop(recipe, framed(crop, ratio * (size[1] / size[0]))));
  }
  const download = (format: string) => { const link = document.createElement("a"); link.href = `/photos/api/photos/${photoId}/developed?format=${format}`; link.download = ""; link.click(); };

  if (cropping) return <div className="revelado encuadre">
    <div className="ajuste"><span className="nombre">{es ? "Proporción" : "Proportion"}</span>
      <select className="h-sel" value={ratioId} onChange={event => pickRatio(event.target.value)} aria-label={es ? "Proporción" : "Proportion"}>{RATIOS.map(item => <option key={item.id} value={item.id}>{item[lang]}</option>)}</select></div>
    <Row setting={{ key: "exposure", low: -45, high: 45, step: 0.1, rest: 0, es: "Enderezar", en: "Straighten" }} value={crop.angle || undefined} lang={lang} proposed={proposed}
      onChange={(angle, step) => change(withCrop(recipe, { ...crop, angle }), step)} onSettle={settle} />
    <div className="linea"><button type="button" className="h-btn" onClick={() => change(turned(recipe, stored))}><Icon name="turn" />{es ? "Girar" : "Rotate"}</button>
      <button type="button" className="h-btn h-btn-0" disabled={!recipe.crop && !recipe.orientation} onClick={() => { onRatio("free"); change(patched(recipe, { crop: null, orientation: null })); }}>{es ? "Foto entera" : "Whole photo"}</button>
      <span className="h-crece" /><button type="button" className="h-btn h-btn-1" onClick={() => onCropping(false)}>{es ? "Hecho" : "Done"}</button></div>
  </div>;

  return <div className="revelado" aria-busy={!develop.ready}>
    <Histogram bins={bins} es={es} />
    <div className="linea">
      <button type="button" className="h-btn" disabled={measuring || !develop.ready} onClick={() => void automatic()}>{measuring ? (es ? "Midiendo…" : "Measuring…") : (es ? "Automático" : "Automatic")}</button>
      <button type="button" className="h-btn" disabled={!develop.ready} onClick={() => onCropping(true)}><Icon name="crop" />{es ? "Encuadrar" : "Crop"}</button>
      <span className="h-crece" />
      <button type="button" className="h-btn h-btn-0 h-btn-i" aria-pressed={comparing} aria-label={es ? "Antes y después" : "Before and after"} title={es ? "Antes y después (Y)" : "Before and after (Y)"} onClick={() => onCompare(!comparing)}><Icon name="split" /></button>
      <button type="button" className="h-btn h-btn-0 h-btn-i" aria-label={es ? "Ver el original mientras se pulsa" : "Hold to see the original"} title={es ? "Mantén pulsado para ver el original (\\)" : "Hold to see the original (\\)"}
        onPointerDown={() => onOriginal(true)} onPointerUp={() => onOriginal(false)} onPointerLeave={() => onOriginal(false)} onPointerCancel={() => onOriginal(false)}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOriginal(true); } }} onKeyUp={() => onOriginal(false)}><Icon name="eye" /></button>
    </div>
    {framing.map(item => <Decision key={item.id} change={item} proposed={proposed} lang={lang}>{item.path === "recipe/orientation" ? (es ? "Propone girarla" : "Proposes rotating it") : (es ? "Propone otro encuadre" : "Proposes another crop")}</Decision>)}
    {GROUPS.map(group => <section key={group.en}>
      <h4>{group[lang]}</h4>
      {group.settings.map(setting => <Row key={setting.key} setting={setting} value={recipe[setting.key]} lang={lang} change={of(setting.key)} proposed={proposed}
        onChange={(value, step) => change(withSetting(recipe, setting, value), step)} onSettle={settle} />)}
    </section>)}
    {develop.error && <p className="error-text" role="alert">{develop.error}</p>}
    <div className="linea final">
      <button type="button" className="h-btn h-btn-0" disabled={!touched} onClick={() => change({})}>{es ? "Volver al original" : "Back to the original"}</button>
      <span className="h-crece" />
      <Menu label={es ? "Más" : "More"} items={[
        { text: es ? "Copiar revelado" : "Copy develop settings", disabled: !touched, run: () => { copyDevelop(recipe); setCopied(true); toast(es ? "Revelado copiado" : "Settings copied"); } },
        { text: es ? "Pegar revelado" : "Paste develop settings", disabled: !copied, run: () => { const kept = copiedDevelop(); if (kept) change({ ...kept, ...(recipe.crop ? { crop: recipe.crop } : {}), ...(recipe.orientation ? { orientation: recipe.orientation } : {}) }); } },
        null,
        { text: es ? "Descargar JPEG" : "Download JPEG", run: () => download("jpg") },
        { text: es ? "Descargar PNG" : "Download PNG", run: () => download("png") },
      ]} />
    </div>
    <PhotoExposure id={photoId} t={t} />
  </div>;
}
