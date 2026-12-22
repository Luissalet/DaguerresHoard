import { useEffect, useState } from "react";
import { api, errorText } from "../api";
import Lightbox from "../components/Lightbox";
import PhotoSelection from "../components/PhotoSelection";
import Icon from "../icons";
import { useCopilotRefresh } from "../copilot-hooks";
import type { Dict } from "../i18n";
import type { Photo, TimelineResult } from "../types";

interface Props {
  t: Dict;
  platformIsWindows: boolean;
}

export default function TimelinePage({ t, platformIsWindows }: Props) {
  const [data, setData] = useState<TimelineResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState<{ year: string; month: string } | null>(null);
  const [monthPhotos, setMonthPhotos] = useState<Photo[]>([]);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [today, setToday] = useState<Photo | null>(null);

  useEffect(() => {
    api
      .timeline()
      .then(setData)
      .catch((e) => setError(errorText(e)));
  }, []);

  useEffect(() => {
    if (!month) return;
    setMonthPhotos([]);
    api
      .listPhotos({ year: Number(month.year), month: Number(month.month), limit: 500 })
      .then((r) => setMonthPhotos(r.results))
      .catch((e) => setError(errorText(e)));
  }, [month]);

  // The assistant finished a turn: reload the overview and the open month in place (not under an open photo).
  useCopilotRefresh(() => {
    api
      .timeline()
      .then(setData)
      .catch(() => {});
    if (month && openIndex === null) {
      api
        .listPhotos({ year: Number(month.year), month: Number(month.month), limit: 500 })
        .then((r) => setMonthPhotos(r.results))
        .catch(() => {});
    }
  });

  if (error) return <p className="error-text aparte">{error}</p>;
  if (!data) return <p className="nota aparte">{t.loading}</p>;

  if (month) {
    return (
      <div>
        <div className="cabeza">
          <button className="h-btn h-btn-0 h-btn-i" type="button" aria-label={t.back_to_timeline} title={t.back_to_timeline} onClick={() => setMonth(null)}><Icon name="back" /></button>
          <h2>{t.month_names[Number(month.month) - 1]} {month.year}</h2>
          <span className="nota">{t.photos_count(monthPhotos.length)}</span>
        </div>
        <PhotoSelection photos={monthPhotos} onOpen={setOpenIndex} t={t} days />
        {openIndex !== null && (
          <Lightbox
            photos={monthPhotos}
            index={openIndex}
            onClose={() => setOpenIndex(null)}
            onIndexChange={setOpenIndex}
            t={t}
            platformIsWindows={platformIsWindows}
          />
        )}
      </div>
    );
  }

  const years = Object.keys(data.months).sort((a, b) => Number(b) - Number(a));
  if (years.length === 0) return <div className="h-vacio"><b>{t.no_results}</b></div>;

  return <div className="anos">
    {data.on_this_day.length > 0 && <section>
      <h3>{t.on_this_day}<span>{t.photos_count(data.on_this_day_count)}</span></h3>
      <div className="tira" data-look="content">{data.on_this_day.map(p => <button key={p.id} type="button" title={p.taken_at.slice(0, 10)} onClick={() => { api.getPhoto(p.id).then(setToday).catch(() => {}); }}>
        <img src={p.thumbnail_url} alt={p.taken_at.slice(0, 4)} /><small>{p.taken_at.slice(0, 4)}</small></button>)}</div>
    </section>}
    {years.map(year => <section key={year}>
      <h3>{year}<span>{t.photos_count(data.years[year] ?? 0)}</span></h3>
      <div className="meses">{Object.entries(data.months[year]).sort(([a], [b]) => Number(b) - Number(a)).map(([m, count]) => <button key={m} type="button" className="mes" onClick={() => setMonth({ year, month: m })}>
        <span className="tira" data-look="content">{(data.samples?.[`${year}-${m}`] ?? []).slice(0, 4).map(id => <img key={id} src={`/photos/api/photos/${id}/thumbnail`} alt="" loading="lazy" />)}</span>
        <b>{t.month_names[Number(m) - 1]}</b><small>{t.photos_count(count)}</small>
      </button>)}</div>
    </section>)}
    {today && <Lightbox photos={[today]} index={0} onClose={() => setToday(null)} onIndexChange={() => {}} t={t} platformIsWindows={platformIsWindows} />}
  </div>;
}
