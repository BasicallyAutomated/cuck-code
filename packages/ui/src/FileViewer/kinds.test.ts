import { describe, expect, it } from 'vitest';
import { directoryOf, extensionOf, resolveBeside, viewerFor } from './kinds.ts';

describe('viewerFor', () => {
  it('picks a viewer by extension, whatever the case', () => {
    expect(viewerFor('a/b/logo.PNG')).toEqual({ kind: 'image', type: 'image/png' });
    expect(viewerFor('icon.svg')).toEqual({ kind: 'image', type: 'image/svg+xml' });
    expect(viewerFor('clip.webm')).toEqual({ kind: 'video', type: 'video/webm' });
    expect(viewerFor('clip.MOV')).toEqual({ kind: 'video', type: 'video/quicktime' });
    expect(viewerFor('song.flac')).toEqual({ kind: 'audio', type: 'audio/flac' });
    expect(viewerFor('ship.glb')).toEqual({ kind: 'model', format: 'glb' });
    expect(viewerFor('part.STL')).toEqual({ kind: 'model', format: 'stl' });
    expect(viewerFor('grass.dds')).toEqual({ kind: 'texture', format: 'dds' });
    expect(viewerFor('sky.exr')).toEqual({ kind: 'texture', format: 'exr' });
    expect(viewerFor('manual.pdf')).toEqual({ kind: 'pdf' });
  });
  it('leaves everything else, and names with no extension, to "other"', () => {
    for (const name of ['app.exe', 'data.bin', 'Makefile', '.png', 'archive.tar.gz', 'tex.ktx2', 'model.fbx']) {
      expect(viewerFor(name)).toEqual({ kind: 'other' });
    }
  });
  it('reads the extension of the last name only', () => {
    expect(extensionOf('dir.png/readme')).toBe('');
    expect(extensionOf('a.b.JPG')).toBe('jpg');
  });
});

describe('resolveBeside', () => {
  it('resolves a reference against the file’s folder', () => {
    expect(resolveBeside('models', 'scene.bin')).toBe('models/scene.bin');
    expect(resolveBeside('models/car', '../tex/wood%20a.png')).toBe('models/tex/wood a.png');
    expect(resolveBeside('', './a.bin')).toBe('a.bin');
    expect(directoryOf('models/car.gltf')).toBe('models');
    expect(directoryOf('car.gltf')).toBe('');
  });
  it('refuses a reference that leaves the project, or is not a file', () => {
    expect(resolveBeside('models', '../../etc/passwd')).toBeNull();
    expect(resolveBeside('', '../a.png')).toBeNull();
    expect(resolveBeside('models', '.')).toBeNull();
    expect(resolveBeside('models', '%E0%A4%A')).toBeNull();
  });
});
