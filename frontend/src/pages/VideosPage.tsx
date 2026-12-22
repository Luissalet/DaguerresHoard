import { useEffect, useRef, useState } from "react";
import { api, errorText, formatBytes } from "../api";
import FrameStrip from "../components/FrameStrip";
import Lightbox from "../components/Lightbox";
import VideoClipExport from "../components/VideoClipExport";
import { useCopilotOpen, useCopilotRefresh } from "../copilot-hooks";
import { useThing } from "../family";
import type { Dict } from "../i18n";
import Icon from "../icons";
import { frameAsPhoto, type LibraryStatus, type VideoDetail, type VideoSummary } from "../types";

interface Props {
  t: Dict;
  platformIsWindows: boolean;
  status: LibraryStatus | null;
  /** A video to open at once (the page was reached through ?video=<id>). */
  initialVideoId?: string | null;
}

export default function VideosPage({ t, platformIsWindows, status, initialVideoId }: Props) {
  const [videos, setVideos] = useState<VideoSummary[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<VideoDetail | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playerFailed, setPlayerFailed] = useState(false);
  const [playerReady, setPlayerReady] = useState(false);
  const [lightIndex, setLightIndex] = useState<number | null>(null);
  const playerRef = useRef<HTMLVideoElement | null>(null);
  const pendingSeek = useRef<number | null>(null);
  const opening = useRef(0);
  useEffect(() => () => { opening.current++; }, []);

  useEffect(() => {
    if (open) return;
    api
      .listVideos({ limit: 200 })
      .then((r) => {
        setVideos(r.results);
        setNote(r.note ?? null);
        setError(null);
      })
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoaded(true));
  }, [open, status?.video_count, status?.indexing]);

  // The shared assistant panel: the open video, and a reload in place when it finishes a turn.
  useCopilotOpen("video", open ? open.id : null, open?.id ?? "");
  useCopilotRefresh(() => {
    const id = open?.id;
    if (id) {
      api
        .getVideo(id)
        .then((fresh) => setOpen((cur) => (cur && cur.id === id ? fresh : cur)))
        .catch(() => {});
    } else {
      api
        .listVideos({ limit: 200 })
        .then((r) => setVideos(r.results))
        .catch(() => {});
    }
  });

  useThing(open ? `hoard://daguerre/video/${open.id}` : null);
  useEffect(() => { if (initialVideoId) void openVideo({ id: initialVideoId }); }, [initialVideoId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function openVideo(v: Pick<VideoSummary, "id">) {
    const ticket = ++opening.current;
    try {
      const detail = await api.getVideo(v.id);
      if (ticket !== opening.current) return;
      setOpen(detail);
      setPlaying(false);
      setPlayerFailed(false);
      setPlayerReady(false);
      setError(null);
    } catch (e) {
      if (ticket === opening.current) setError(errorText(e));
    }
  }

  function seekTo(ts: number) {
    const el = playerRef.current;
    if (el) {
      el.currentTime = ts;
    } else {
      pendingSeek.current = ts;
    }
  }

  if (open) {
    const photos = open.frames.map((f) => frameAsPhoto(open, f));
    return (
      <div className="un-video">
        <div className="cabeza">
          <button className="h-btn h-btn-0 h-btn-i" type="button" aria-label={t.nav_videos} title={t.nav_videos} onClick={() => { opening.current++; setOpen(null); }}><Icon name="back" /></button>
          <h2 title={open.path}>{open.name}</h2>
          <span className="nota">{[open.duration_label, open.width && open.height ? `${open.width} × ${open.height}` : null, open.taken_at ? open.taken_at.slice(0, 10) : null, formatBytes(open.size)].filter(Boolean).join(", ")}</span>
        </div>
        {playing ? (
          <>
            <video
              ref={(el) => {
                playerRef.current = el;
                if (el && pendingSeek.current !== null) {
                  const ts = pendingSeek.current;
                  pendingSeek.current = null;
                  el.addEventListener("loadedmetadata", () => (el.currentTime = ts), { once: true });
                }
              }}
              className="video-player"
              src={api.videoStreamUrl(open.id)}
              controls
              preload="metadata"
              onLoadedMetadata={() => setPlayerReady(true)}
              onError={() => setPlayerFailed(true)}
            />
            {playerFailed && <p className="error-text">{t.video_player_failed}</p>}
            <button className="h-btn" onClick={() => setPlaying(false)}>
              {t.video_hide_player}
            </button>
          </>
        ) : (
          <button className="h-btn" onClick={() => setPlaying(true)}>
            <Icon name="play" /> {t.video_play_from(open.frames[0]?.timestamp ?? "00:00")}
          </button>
        )}
        <VideoClipExport key={open.id} video={open} t={t} positionReady={playing && playerReady && !playerFailed}
          getPosition={() => playerRef.current && playerRef.current.readyState >= 1 ? playerRef.current.currentTime : null} />
        <h4>{t.video_frames_n(open.frame_count)}</h4>
        {open.frames.length === 0 ? (
          <p className="muted">{open.error ?? t.video_no_frames}</p>
        ) : (
          <FrameStrip
            frames={open.frames}
            onPick={(f) => {
              if (playing) seekTo(f.ts);
              setLightIndex(open.frames.findIndex((x) => x.id === f.id));
            }}
          />
        )}
        {lightIndex !== null && (
          <Lightbox
            photos={photos}
            index={lightIndex}
            onClose={() => setLightIndex(null)}
            onIndexChange={(i) => {
              setLightIndex(i);
              if (playing) seekTo(open.frames[i].ts);
            }}
            t={t}
            platformIsWindows={platformIsWindows}
          />
        )}
      </div>
    );
  }

  if (loaded && videos.length === 0) return <div className="h-vacio"><b>{error ? t.error_generic : t.videos_empty_title}</b><span>{error ?? note ?? t.videos_empty_body}</span></div>;

  return <div>
    {note && <p className="nota aparte">{note}</p>}
    {error && <p className="error-text aparte" role="alert">{error}</p>}
    <div className="h-cosas" data-look="content">
      {videos.map((v) => <div key={v.id} className="h-cosa video" data-hoard-thing={`hoard://daguerre/video/${v.id}`} data-hoard-type="video" data-hoard-title={v.name}>
        <button className="video-card" type="button" onClick={() => openVideo(v)} title={v.path} aria-label={v.name}>
          {v.thumbnail_url && <img src={v.thumbnail_url} alt="" loading="lazy" decoding="async" />}
          {v.duration_label && <span className="foto-dato">{v.duration_label}</span>}
        </button>
        <b>{v.name}</b><small>{[v.taken_at ? v.taken_at.slice(0, 10) : null, t.video_frames_n(v.frame_count)].filter(Boolean).join(", ")}</small>
      </div>)}
    </div>
  </div>;
}
