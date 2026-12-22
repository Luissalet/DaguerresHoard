import { useEffect, useState } from "react";
import { api, errorText } from "../api";
import Lightbox from "../components/Lightbox";
import PhotoSelection from "../components/PhotoSelection";
import Icon from "../icons";
import { useCopilotRefresh } from "../copilot-hooks";
import type { Dict } from "../i18n";
import type { Photo } from "../types";

interface Props {
  t: Dict;
  platformIsWindows: boolean;
  onOpenSettings: () => void;
}

/** The library keeps the names of countries in English; the page says them in its own language. */
const CODES: Record<string, string> = {};
function countryName(name: string, lang: string): string {
  if (lang === "en" || typeof Intl.DisplayNames !== "function") return name;
  if (!CODES.Spain) {
    const english = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
    for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) { const code = String.fromCharCode(a, b), found = english.of(code); if (found && !CODES[found]) CODES[found] = code; }
  }
  return (CODES[name] && new Intl.DisplayNames(lang, { type: "region" }).of(CODES[name])) || name;
}

type Countries = Record<string, { city: string; count: number; sample_thumbnail_url: string }[]>;

export default function PlacesPage({ t, platformIsWindows, onOpenSettings }: Props) {
  const [countries, setCountries] = useState<Countries | null>(null);
  const [approximateCount, setApproximateCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [cityPhotos, setCityPhotos] = useState<Photo[]>([]);
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  useEffect(() => {
    api
      .places()
      .then((r) => {
        setCountries(r.countries);
        // the backend only adds `note` while the bundled 10-city table is
        // in use; with the world data already downloaded, suggesting it
        // again would be wrong
        setApproximateCount(r.note ? (r.approximate_count ?? 0) : 0);
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  useEffect(() => {
    if (!city) return;
    setCityPhotos([]);
    api
      .listPhotos({ place: city, limit: 500 })
      .then((r) => setCityPhotos(r.results))
      .catch((e) => setError(errorText(e)));
  }, [city]);

  // The assistant finished a turn: reload the places and the open city in place (not under an open photo).
  useCopilotRefresh(() => {
    api
      .places()
      .then((r) => setCountries(r.countries))
      .catch(() => {});
    if (city && openIndex === null) {
      api
        .listPhotos({ place: city, limit: 500 })
        .then((r) => setCityPhotos(r.results))
        .catch(() => {});
    }
  });

  if (error) return <p className="error-text aparte">{error}</p>;
  if (!countries) return <p className="nota aparte">{t.loading}</p>;

  if (city) {
    return (
      <div>
        <div className="cabeza">
          <button className="h-btn h-btn-0 h-btn-i" type="button" aria-label={t.nav_places} title={t.nav_places} onClick={() => setCity(null)}><Icon name="back" /></button>
          <h2>{city}</h2><span className="nota">{t.photos_count(cityPhotos.length)}</span>
        </div>
        <PhotoSelection photos={cityPhotos} onOpen={setOpenIndex} t={t} days />
        {openIndex !== null && (
          <Lightbox
            photos={cityPhotos}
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

  const names = Object.keys(countries).sort();
  const approximateNotice = approximateCount > 0 && <div className="h-aviso">
    <span className="h-crece">{t.places_approximate_note(approximateCount)}</span>
    <button className="h-btn h-btn-0 h-btn-s" type="button" onClick={onOpenSettings}>{t.open_settings}</button>
  </div>;

  if (names.length === 0) return <div>{approximateNotice}<div className="h-vacio"><b>{t.places_empty}</b></div></div>;

  return <div>
    {approximateNotice}
    <div className="anos paises">{names.map(country => <section key={country}>
      <h3>{countryName(country, document.documentElement.lang || "es")}<span>{t.photos_count(countries[country].reduce((sum, c) => sum + c.count, 0))}</span></h3>
      <div className="h-cosas" data-look="content">{countries[country].map(c => <button key={c.city} type="button" className="h-cosa lugar" onClick={() => setCity(c.city)}>
        <img src={c.sample_thumbnail_url} alt="" loading="lazy" /><b>{c.city}</b><small>{t.photos_count(c.count)}</small></button>)}</div>
    </section>)}</div>
  </div>;
}
