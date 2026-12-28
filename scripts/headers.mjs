import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const text = readFileSync('dist/.htaccess', 'utf8');
const body = text.slice(text.indexOf('<IfModule mod_headers.c>'));

// The unconditional headers Apache would send with a file. Later sections win.
export function headers(path) {
  const sent = {};
  const read = part => {
    for (const [, name, value] of part.matchAll(/Header (?:always )?set (\S+) "([^"]*)"$/gm)) sent[name] = value;
  };
  read(body.replace(/<(Files\w*) [\s\S]*?<\/\1>/g, ''));
  for (const [, , pattern, part] of body.matchAll(/<(FilesMatch|Files) "([^"]+)">([\s\S]*?)<\/\1>/g)) {
    if (new RegExp(pattern).test(basename(path))) read(part);
  }
  return sent;
}
