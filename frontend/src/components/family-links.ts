export const FAMILY = "/photos/api/family";
export const PRODUCTION_APP_NAMES = { prospero: "Prospero", vitruvius: "Vitruvius", seurat: "Seurat", atlas: "Atlas" };

export function familyAddress(kind: "album" | "photo", id: string) {
  return `hoard://daguerre/${kind}/${encodeURIComponent(id)}`;
}

export function familyReferenceAddress(ref: { uri: string; locator?: string }) {
  return ref.uri + (ref.locator ? "#" + encodeURIComponent(ref.locator) : "");
}

export function productionListPath(query = "") {
  const params = new URLSearchParams({ view: "production" });
  if (query.trim()) params.set("q", query);
  return "/photos/?" + params.toString();
}

export function productionBoardPath(id: string, revision?: string, shot?: string, returnQuery = "") {
  const params = new URLSearchParams({ board: id });
  if (revision) params.set("revision", revision);
  if (shot) params.set("shot", shot);
  if (returnQuery.trim()) params.set("q", returnQuery);
  return "/photos/?" + params.toString();
}

export function productionShotAddress(address: string, shot: string | null) {
  const url = new URL(address);
  if (shot) url.searchParams.set("shot", shot);
  else url.searchParams.delete("shot");
  return url.href;
}

export function loadScript(name: string) {
  const src = `${FAMILY}/${name}.js`;
  if (document.querySelector(`script[src="${src}"]`)) return;
  const script = document.createElement("script");
  script.type = "module";
  script.src = src;
  document.head.append(script);
}
