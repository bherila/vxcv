// The whole tool lives in ./pdf and uses nothing else from this site.
import { add } from './pdf/index.ts';
import { receive } from './lib/transfer.ts';

receive(({ files = [] }) => void add(files));
