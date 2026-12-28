const endings = /\.(jpe?g|jfif|png|webp|avif|gif|hei[cf]|bmp|tiff?|ico)$/i;

export function rename(name: string, extension: string) {
  // Some systems reject these characters, and a slash would make a folder in the zip.
  const stem = name.replace(endings, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/^[.\s]+|[.\s]+$/g, '');
  return (stem || 'image') + '.' + extension;
}

// Files that differ only in case would replace each other on many computers.
export function unique(names: string[]) {
  const taken = new Set<string>();
  const wanted = new Set(names.map(name => name.normalize().toLowerCase()));
  return names.map(name => {
    const dot = name.lastIndexOf('.');
    let result = name;
    for (let n = 2; taken.has(result.normalize().toLowerCase()) || result !== name && wanted.has(result.normalize().toLowerCase()); n++) {
      result = `${name.slice(0, dot)}-${n}${name.slice(dot)}`;
    }
    taken.add(result.normalize().toLowerCase());
    return result;
  });
}
