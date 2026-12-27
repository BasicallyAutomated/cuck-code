# Add a 3D view

3D is for things that must be looked at from several sides: a model someone opened, a part, a space. Never
decoration ([07 Graphics › 3D](../design-bible/07-graphics.md#3d)). The template ships two library components
(`packages/ui/src/ThreeD`) and two real uses, each behind a switch in `config/capabilities.ts` (`CAPABILITIES.threeD`):

- `ModelViewer` previews `.glb` / `.gltf` files in the Files details sheet (`threeD.modelViewer`);
- the Apps `model` block shows a model in an app (`threeD.appsBlock`);
- `threeD.enabled` is the master switch both read.

## How it is built

- **One lazy chunk.** three.js and @react-three/fiber load only through `packages/ui/src/ThreeD/runtime.ts`, the first time
  a view mounts. `Scene3D` and `ModelViewer` are its doors: they reserve the frame (toolbar disabled, the stage of a
  fixed shape) while it loads, and show `Scene3DFallback` without downloading anything on a device without WebGL.
  Lint refuses an import of `three` or `@react-three/*` outside `packages/ui/src/ThreeD`; the chunk has its own budget in
  `config/budgets.ts`.
- **No drei.** The view uses three's own addons (OrbitControls, GLTFLoader, RoomEnvironment): drei pulls dozens of
  packages (hls.js, MediaPipe…) for helpers this does not need.
- **Rendering rules.** `frameloop` is "demand" (one frame per change); "always" only while `animating` or
  `autoRotate`; "never" while the stage is off screen (IntersectionObserver) or the tab hidden. Under reduced motion
  there is no auto-rotation and Reset view jumps instead of gliding (the glide is timed by `--duration-slow`, which
  the reduced-motion stylesheet zeroes).
- **Brand colours.** The background, grid and lights come from the tokens in `SCENE_PALETTE`, resolved at the stage
  and read again on a theme or scheme change. Scene content reads them with `useScene3DPalette()`.
- **Accessibility.** The canvas sits in an application surface (`ApplicationSurface`) named by `label`, described by
  `description` plus the keys: arrows turn, Shift+arrows move, + and − zoom, Home resets. The toolbar's Reset view,
  Zoom in and Zoom out do the same by pointer. The canvas itself is `aria-hidden`.
- **Failure.** A context the GPU drops pauses the view: the canvas stays (hidden) under Scene3DFallback `lost`, and
  the view draws again on its own when the browser restores the context (`webglcontextrestored`). A canvas that
  cannot start shows `failed`. Both offer Reload view (a fresh canvas).

## Steps: a model from the server

1. Fetch bytes through the model proxy, never from the webview: `ApiClient.fetchModel(url)` →
   `GET /v1/media/proxy/model` (glTF only, `MODEL_PROXY_TYPES`). The glue hook `useModelSource(url, version)`
   (`src/app/models.ts`) gives a ModelViewer its `source`.
2. Gate the use site on its switch, read as `CAPABILITIES.threeD.<key>` (with `threeD.enabled`).
3. Render `<ModelViewer label={…} source={source} />`; pass `limits` to differ from `MODEL_LIMITS`.

## Steps: a scene of your own

1. Write the scene content as a library part in `packages/ui/src/ThreeD/`: @react-three/fiber elements (`<mesh>`,
   `<group>`), colours from `useScene3DPalette()` only. Import it only from modules the runtime chunk reaches.
2. Render it as `Scene3D`'s children, with a `view` (the home camera) that frames it.
3. Add a gallery specimen and an 08-components row ([add a component](add-a-component.md)).

## Performance rules

- **Draw calls** cost more than triangles: merge static meshes that share a material; a mesh with an array of
  materials draws once per group.
- **Instancing:** many copies of one mesh are one InstancedMesh (one draw call per material), not many meshes.
- **Textures:** at most 2048 px for most uses (4096 is the preview's hard limit); power-of-two sizes; compressed
  formats need a decoder (KTX2, Draco, meshopt) that this template does not ship, so a model that requires one is
  refused with a message.
- **Frames on demand:** never set `animating` for a still scene; call invalidate (or change a prop) after changing
  content from outside React.
- **Disposal:** whatever you create (geometries, materials, textures, render targets) you release on unmount.
  @react-three/fiber disposes what it created from JSX; an object you hand it as `<primitive object={…}
dispose={null}>` is yours (ModelViewer releases the parsed model with `disposeObject` from
  `packages/ui/src/ThreeD/ModelViewer/model.ts`). Unmounting a Scene3D disposes the renderer and forces its context loss, so
  views mounted and unmounted again never pile up WebGL contexts (browsers cap them near 16).

## CSP

The production policy (`config/csp.ts`) has no `'unsafe-eval'`, no inline styles and no `blob:` or `data:` in
`connect-src`. three.js and @react-three/fiber need none of them: they never evaluate code and style the canvas
only through CSSOM properties. Two things are handled:

- glTF JSON with data: URI buffers would be fetched (`connect-src`): `prepareModel` (`src/lib/gltf/prepare.ts`)
  turns every file into one self-contained GLB before parsing;
- GLTFLoader's default picture loader fetches blob: URLs: the view swaps in TextureLoader (an image element on a
  blob: URL, which `img-src` allows).

`tests/e2e/gallery/three-d-csp.spec.ts` proves it on the preview build.

## Remove 3D

Turning `threeD.enabled` off removes every 3D view and model request. To delete it for good:

1. `pnpm component:remove` each of `Scene3D`, `Scene3DFallback`, `ModelViewer`, `ModelStats`, `ModelLoadProgress`,
   `ModelNotice`, `AppModelBlock`, then delete what is left of `packages/ui/src/ThreeD` and `src/lib/gltf`.
2. Delete the `model` block (its type and spec in `src/api/contract/app-document.ts`, the `modelUrl` prop kind,
   its `APP_BLOCKS` entry, `src/app/apps/registry.ts`).
3. Delete the `proxyModel` endpoint (contract, HTTP route, mock, `src/mocks/models.ts`), `src/app/models.ts`, the
   `ui.threeD` copy, `tests/unit/three-d`, the 3D budget line, then `pnpm contract:openapi`.
4. `pnpm remove three @react-three/fiber @types/three`, `pnpm licenses:gen`, and delete the `threeD` group.

## Backend checklist

- The model proxy fetches the remote URL server-side, checks it is glTF (`model/gltf-binary` or
  `model/gltf+json`), caps the size it relays (the view refuses more than 25 MB) and answers it with that type.
- It applies the same SSRF rules as the image proxy (no private addresses, no redirects to them).

## Tests to add

- Unit: your glue's on and off states, pinning the switch (`withSwitches`); content disposal through `dispose` events
  (`tests/unit/three-d/model.test.ts` shows how).
- Browser: a frame really renders and contexts are released (`packages/ui/src/ThreeD/Scene3D/Scene3D.browser.test.tsx`).
- e2e: the preview in its page with axe in both schemes, and the keys.

**Done when:** `pnpm verify` is green.
