export const FAMILY = "/photos/api/family";

export function familyAddress(kind: "album" | "photo", id: string) {
  return `hoard://daguerre/${kind}/${encodeURIComponent(id)}`;
}

export function loadScript(name: string) {
  const src = `${FAMILY}/${name}.js`;
  if (document.querySelector(`script[src="${src}"]`)) return;
  const script = document.createElement("script");
  script.type = "module";
  script.src = src;
  document.head.append(script);
}
