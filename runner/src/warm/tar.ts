/**
 * A minimal ustar writer (A3.18): the warm build copies a project's installed manifests into its build container
 * through the engine's archive endpoint, never through a mount of the project folder (the build runs as root on a
 * writable file system and must not see the project's tree). Regular files only, names under 100 bytes.
 */
function header(name: string, size: number, mtime: number): Buffer {
  const block = Buffer.alloc(512, 0);
  const put = (text: string, at: number, length: number) => {
    block.write(text.slice(0, length), at, length, 'utf8');
  };
  const octal = (value: number, length: number) => value.toString(8).padStart(length - 1, '0');
  if (Buffer.byteLength(name) >= 100) throw new Error(`tar: name too long: ${name}`);
  put(name, 0, 100);
  put(octal(0o644, 8), 100, 8);
  put(octal(0, 8), 108, 8);
  put(octal(0, 8), 116, 8);
  put(octal(size, 12), 124, 12);
  put(octal(mtime, 12), 136, 12);
  put('        ', 148, 8);
  put('0', 156, 1);
  put('ustar', 257, 6);
  put('00', 263, 2);
  let sum = 0;
  for (const byte of block) sum += byte;
  put(`${octal(sum, 7)}\0`, 148, 8);
  return block;
}

export function tarOf(files: Readonly<Record<string, string>>, mtime = 0): Buffer {
  const parts: Buffer[] = [];
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    parts.push(header(name, data.length, mtime), data, Buffer.alloc((512 - (data.length % 512)) % 512, 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  return Buffer.concat(parts);
}
