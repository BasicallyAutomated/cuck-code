/** A root-relative path's file name and its folder ('' at the root). */
export function splitPath(path: string): { readonly name: string; readonly directory: string } {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? { name: path, directory: '' } : { name: path.slice(slash + 1), directory: path.slice(0, slash) };
}
