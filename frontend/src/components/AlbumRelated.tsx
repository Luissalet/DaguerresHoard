import { createElement, useEffect, useRef } from "react";
import { dict, type Dict } from "../i18n";

const FAMILY = "/photos/api/family";

interface FamilyLinksHandle {
  open(link: HTMLAnchorElement, options: { tab: boolean }): Promise<void>;
  disconnect(): void;
}

function loadScript(name: string) {
  const src = `${FAMILY}/${name}.js`;
  if (document.querySelector(`script[src="${src}"]`)) return;
  const script = document.createElement("script");
  script.type = "module";
  script.src = src;
  document.head.append(script);
}

export default function AlbumRelated({ id, title, t }: { id: string; title: string; t: Dict }) {
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadScript("uri-links");
    loadScript("related");
    const element = panel.current;
    if (!element) return;
    let handle: FamilyLinksHandle | undefined;

    function open(event: MouseEvent) {
      const links = (window as Window & { hoardLinks?: {
        enhance(root: ShadowRoot, options: { endpoint: string; observe: boolean; describe: boolean }): FamilyLinksHandle;
      } }).hoardLinks;
      const link = event.composedPath().find((node): node is HTMLAnchorElement =>
        node instanceof HTMLAnchorElement && Boolean(node.dataset.uri));
      if (!links || !link || (event.button !== 0 && event.button !== 1)) return;
      const root = link.getRootNode();
      if (!(root instanceof ShadowRoot)) return;

      event.preventDefault();
      event.stopPropagation();
      handle ??= links.enhance(root, { endpoint: `${FAMILY}/open`, describe: false, observe: false });
      link.dataset.hoardUri = link.dataset.uri;
      void handle.open(link, { tab: event.button === 1 || event.ctrlKey || event.metaKey });
    }

    element.addEventListener("click", open, true);
    element.addEventListener("auxclick", open, true);
    return () => {
      element.removeEventListener("click", open, true);
      element.removeEventListener("auxclick", open, true);
      handle?.disconnect();
    };
  }, [id]);

  return <div ref={panel} className="album-related">
    {createElement("hoard-related", {
      uri: `hoard://daguerre/album/${encodeURIComponent(id)}`,
      "item-title": title,
      endpoint: `${FAMILY}/related`,
      limit: "6",
      lang: t === dict.es ? "es" : "en",
    })}
  </div>;
}
