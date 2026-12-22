import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Icon from "../icons";

export interface MenuItem { text: string; run: () => void; danger?: boolean; disabled?: boolean; hint?: string }

/** A button that opens a menu; ``null`` among the items is a line. */
export default function Menu({ label, items, children, className = "h-btn h-btn-0 h-btn-i" }: {
  label: string; items: (MenuItem | null)[]; children?: ReactNode; className?: string;
}) {
  const button = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = (focus = true) => { setOpen(false); if (focus) button.current?.focus(); };

  useEffect(() => {
    if (!open || !box.current || !button.current) return;
    const at = button.current.getBoundingClientRect(), node = box.current;
    node.style.left = `${Math.max(8, Math.min(at.left, innerWidth - node.offsetWidth - 8))}px`;
    node.style.top = `${at.bottom + node.offsetHeight + 12 > innerHeight ? Math.max(8, at.top - node.offsetHeight - 4) : at.bottom + 4}px`;
    node.querySelector("button")?.focus();
    const away = (event: PointerEvent) => { if (!node.contains(event.target as Node) && !button.current?.contains(event.target as Node)) close(false); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open]);

  function key(event: React.KeyboardEvent) {
    const rows = [...box.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")], at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape" || event.key === "Tab") close();
    else if (event.key === "ArrowDown") rows[(at + 1) % rows.length]?.focus();
    else if (event.key === "ArrowUp") rows.at(at - 1)?.focus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  return <>
    <button ref={button} type="button" className={className} aria-haspopup="menu" aria-expanded={open} aria-label={children ? undefined : label} title={children ? undefined : label} onClick={() => setOpen(!open)}>
      {children ?? <Icon name="more" />}
    </button>
    {open && createPortal(<div ref={box} className="h-menu h-suelto" role="menu" aria-label={label} onKeyDown={key}>
      {items.map((item, index) => item
        ? <button key={item.text} type="button" role="menuitem" className={`h-fila${item.danger ? " peligro" : ""}`} disabled={item.disabled} onClick={() => { close(); item.run(); }}>
            <span className="h-crece">{item.text}</span>{item.hint && <small>{item.hint}</small>}</button>
        : <hr key={index} />)}
    </div>, document.body)}
  </>;
}
