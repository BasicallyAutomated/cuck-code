/**
 * The 3D chunk: everything that imports three.js or @react-three/fiber, behind one dynamic import so the engine is
 * one download, loaded the first time a 3D view mounts (Scene3D.tsx and ModelViewer.tsx are its doors) and never part
 * of the entry or a route's chunk. Its size is budgeted in config/budgets.ts. Only modules under packages/ui/src/ThreeD may
 * import three or @react-three/* (lint), and only from here down.
 */
export { Scene3DView } from './Scene3D/Scene3DView.tsx';
export { ModelViewerView } from './ModelViewer/ModelViewerView.tsx';
export { TextureViewerView } from './TextureViewer/TextureViewerView.tsx';
