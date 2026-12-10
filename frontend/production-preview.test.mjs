import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, create } from "react-test-renderer";
import { createServer } from "vite";

test("storyboard preview advances using the saved durations and can jump to an earlier shot", async () => {
  const timers = new Map();
  let nextTimer = 0;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = {
    setTimeout(callback, delay) {
      const id = ++nextTimer;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
  };
  const server = await createServer({ configFile: false, appType: "custom",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
    ssr: { external: ["react", "react-dom", "lucide-react"] } });
  let view;
  try {
    const { default: Preview } = await server.ssrLoadModule("/src/components/ProductionPreview.tsx");
    const { dict } = await server.ssrLoadModule("/src/i18n.ts");
    const shots = [
      { key: "first", name: "First photo", caption: "First caption", duration_ms: 750, start_ms: 0, end_ms: 750, preview_url: "/preview/first" },
      { key: "second", name: "Second photo", caption: "Second caption", duration_ms: 1250, start_ms: 750, end_ms: 2000, preview_url: "/preview/second" },
    ];
    const jumped = [];
    await act(async () => { view = create(React.createElement(Preview, {
      t: dict.en, shots, archived: false, onJump: key => jumped.push(key),
    })); });
    const button = name => view.root.findAllByType("button").find(item =>
      item.props["aria-label"] === name || item.children.includes(name));
    const advance = async duration => {
      const [id, timer] = timers.entries().next().value;
      assert.equal(timer.delay, duration);
      timers.delete(id);
      await act(async () => timer.callback());
    };

    await act(async () => button("Play preview").props.onClick());
    await advance(750);
    assert.equal(view.root.findByType("img").props.src, "/preview/second");
    assert.equal(view.root.findByType("figcaption").children[0], "Second caption");
    await act(async () => button("Edit this shot").props.onClick());
    assert.deepEqual(jumped, ["second"]);
    await advance(1250);
    assert.ok(button("Play again"));
    assert.equal(timers.size, 0);
    await act(async () => button("Previous shot").props.onClick());
    assert.equal(view.root.findByType("img").props.src, "/preview/first");
    assert.ok(button("Play preview"));
  } finally {
    if (view) await act(async () => view.unmount());
    await server.close();
    delete globalThis.window;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});

test("shot navigation finds captions and filenames and opens the original position", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createServer({ configFile: false, appType: "custom",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
    ssr: { external: ["react", "react-dom"] } });
  let view;
  try {
    const { default: Navigation } = await server.ssrLoadModule("/src/components/ProductionShotNavigation.tsx");
    const { dict } = await server.ssrLoadModule("/src/i18n.ts");
    const board = { total_duration_ms: 6000, shots: [
      { key: "first", name: "sample-a.jpg", caption: "Lago", start_ms: 0 },
      { key: "second", name: "sample-b.jpg", caption: "Árbol", start_ms: 2000 },
      { key: "third", name: "sample-c.jpg", caption: "Puerta", start_ms: 4000 },
    ] };
    const selected = [];
    await act(async () => { view = create(React.createElement(Navigation, {
      board, selected: null, t: dict.es, onSelect: key => selected.push(key),
    })); });
    const search = view.root.findByType("input");
    await act(async () => search.props.onChange({ target: { value: "ARBOL sample-b" } }));
    const options = view.root.findAllByType("option");
    assert.deepEqual(options.map(option => option.props.value), ["", "second"]);
    assert.match(options[1].children.join(""), /^2\. Árbol/);
    await act(async () => search.props.onKeyDown({ key: "Enter", preventDefault() {} }));
    assert.deepEqual(selected, ["second"]);
    await act(async () => search.props.onChange({ target: { value: "No matches" } }));
    assert.ok(view.root.findByType("select").props.disabled);
    assert.equal(view.root.findByProps({ role: "status" }).children[0], "No hay tomas que coincidan.");
  } finally {
    if (view) await act(async () => view.unmount());
    await server.close();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});

test("order editor moves selected shots together without changing their relative order", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createServer({ configFile: false, appType: "custom",
    server: { middlewareMode: true, hmr: false, watch: null },
    ssr: { external: ["react", "react-dom", "lucide-react"] } });
  let view;
  try {
    const { default: OrderList } = await server.ssrLoadModule("/src/components/OrderList.tsx");
    const { dict } = await server.ssrLoadModule("/src/i18n.ts");
    const items = ["A", "B", "C", "D"].map(key => ({ key, name: key, preview: "/sample.jpg" }));
    const saves = [];
    await act(async () => { view = create(React.createElement(OrderList, {
      items, t: dict.en, label: "Order shots", removeLabel: "Remove", batchMove: true,
      onSave: async (keys, removed) => { saves.push({ keys, removed }); },
    })); });
    const button = name => view.root.findAllByType("button").find(item => item.children.includes(name));
    const labels = () => view.root.findAllByType("label").map(item => item.findByType("span").children.join(""));
    assert.ok(button("Move to start").props.disabled);
    await act(async () => view.root.findAllByType("input")[3].props.onChange({ target: { checked: true } }));
    await act(async () => view.root.findAllByType("input")[1].props.onChange({ target: { checked: true } }));
    await act(async () => button("Move to start").props.onClick());
    assert.deepEqual(labels(), ["1. B", "2. D", "3. A", "4. C"]);
    await act(async () => button("Move to end").props.onClick());
    await act(async () => button("Save").props.onClick());
    assert.deepEqual(saves, [{ keys: ["A", "C", "B", "D"], removed: [] }]);
  } finally {
    if (view) await act(async () => view.unmount());
    await server.close();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});
