export const FAMILY = "/photos/api/family";

export function loadScript(name: string) {
  const src = `${FAMILY}/${name}.js`;
  if (document.querySelector(`script[src="${src}"]`)) return;
  const script = document.createElement("script");
  script.type = "module";
  script.src = src;
  document.head.append(script);
}
