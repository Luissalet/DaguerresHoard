import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, create } from "react-test-renderer";
import { createServer } from "vite";

const start = () => createServer({ configFile: false, appType: "custom", optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false, watch: null }, ssr: { external: ["react", "react-dom"] } });
const rest = ms => act(async () => { await new Promise(done => setTimeout(done, ms)); });

test("developing sends only what changed, keeps what is being tried when saving fails and never mixes two photos", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  const server = await start();
  let view, develop;
  try {
    const { useDevelop } = await server.ssrLoadModule("/src/develop/useDevelop.ts");
    const { api } = await server.ssrLoadModule("/src/api.ts");
    const { buildContext, CONTEXT_EVENT } = await server.ssrLoadModule("/src/copilot-context.ts");
    const stored = { A: { exposure: 1, contrast: 10 }, B: { saturation: 5 } }, calls = [];
    let refuse = false;
    api.getEdits = async id => ({ photo_id: id, recipe: structuredClone(stored[id]) });
    api.setEdits = async (id, body) => {
      calls.push([id, structuredClone(body)]);
      if (refuse) { refuse = false; throw new Error("The disk is full"); }
      for (const [key, value] of Object.entries(body.recipe)) if (value === null) delete stored[id][key]; else stored[id][key] = value;
      return { photo_id: id, recipe: structuredClone(stored[id]) };
    };
    const Photo = ({ id }) => { develop = useDevelop(id); return null; };
    await act(async () => { view = create(React.createElement(Photo, { id: "A" })); });
    assert.equal(develop.ready, true);
    assert.deepEqual(develop.recipe, { exposure: 1, contrast: 10 });

    // a drag is one step to undo, and one save with the one setting it moved
    await act(async () => { develop.change({ ...develop.recipe, exposure: 1.2 }, false); });
    await act(async () => { develop.change({ ...develop.recipe, exposure: 1.5 }, false); develop.settle(); });
    await rest(520);
    assert.deepEqual(calls, [["A", { recipe: { exposure: 1.5 } }]]);
    await act(async () => { develop.undo(); }); await rest(520);
    assert.deepEqual(develop.recipe, { exposure: 1, contrast: 10 });
    assert.deepEqual(calls.at(-1), ["A", { recipe: { exposure: 1 } }]);
    await act(async () => { develop.redo(); }); await rest(520);
    assert.deepEqual(stored.A, { exposure: 1.5, contrast: 10 });

    // a setting put back to rest leaves the recipe; a failure keeps it on screen, unsaved
    refuse = true;
    await act(async () => { develop.change({ exposure: 1.5 }); }); await rest(520);
    assert.deepEqual(calls.at(-1), ["A", { recipe: { contrast: null } }]);
    assert.match(develop.error, /disk is full/);
    assert.deepEqual(develop.recipe, { exposure: 1.5 });
    assert.deepEqual(develop.saved, { exposure: 1.5, contrast: 10 });
    let form; const event = new Event(CONTEXT_EVENT); event.detail = { provide: value => { form = value; } }; window.dispatchEvent(event);
    assert.equal(form.kind, "photo-develop"); assert.equal(form.dirty, true);
    const context = await buildContext({ getPhoto: async id => ({ id, path: `C:/fake/${id}.jpg` }), getEdits: api.getEdits, getAlbum: async () => null, getVideo: async () => null },
      { page: "library", photo: { id: "A", name: "A.jpg" }, album: null, video: null, search: null }, [form]);
    assert.deepEqual(context.view.editor.fields.recipe, { exposure: 1.5 });

    // leaving the photo saves it on its own photo, and the other one starts clean
    await act(async () => { view.update(React.createElement(Photo, { id: "B" })); }); await rest(20);
    assert.deepEqual(calls.at(-1), ["A", { recipe: { contrast: null } }]);
    assert.deepEqual(stored.A, { exposure: 1.5 });
    assert.deepEqual(develop.recipe, { saturation: 5 });
    assert.equal(develop.canUndo, false);
  } finally {
    if (view) await act(async () => view.unmount());
    await server.close(); delete globalThis.window; delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});

test("a recipe says what it changes, turns with its crop and shows what is proposed", async () => {
  const server = await start();
  try {
    const { patchOf, patched, withSetting, withCrop, turned, settingOf, show, WHOLE_FRAME } = await server.ssrLoadModule("/src/develop/recipe.ts");
    const { withProposed } = await server.ssrLoadModule("/src/develop/proposals.ts");
    assert.deepEqual(patchOf({ exposure: 1, contrast: 3 }, { exposure: 1, shadows: 9 }), { contrast: null, shadows: 9 });
    assert.deepEqual(patched({ exposure: 1, contrast: 3 }, { contrast: null, shadows: 9 }), { exposure: 1, shadows: 9 });
    assert.deepEqual(withSetting({ temperature: 6000 }, settingOf("temperature"), settingOf("temperature").rest), {});
    assert.deepEqual(withCrop({ crop: { ...WHOLE_FRAME, left: .2 } }, WHOLE_FRAME), {});
    let recipe = { crop: { left: .1, top: .2, right: .7, bottom: .9, angle: 2 } };
    for (let i = 0; i < 4; i++) recipe = turned(recipe, 1);
    assert.equal(recipe.orientation, undefined);
    for (const [key, value] of Object.entries({ left: .1, top: .2, right: .7, bottom: .9 })) assert.ok(Math.abs(recipe.crop[key] - value) < 1e-9);
    assert.equal(show("exposure", 0.55, "es"), "+0,55");
    const change = (path, after, op = "replace") => ({ id: path, path, op, after, status: "pending" });
    assert.deepEqual(withProposed({ exposure: 1, contrast: 3 }, [change("recipe/exposure", .5), change("recipe/contrast", null, "delete"), change("rating", 4), change("recipe/crop/left", .1)]),
      { exposure: .5, crop: { left: .1, top: 0, right: 1, bottom: 1, angle: 0 } });
  } finally { await server.close(); }
});
