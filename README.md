# vxcv

Browser tools and app picker for [vxcv.com](https://vxcv.com). Laravel and Blade serve the same Vite HTML that the browser saves for offline use. [Server setup and private usage reports](server/README.md) cover MariaDB, consent and counting limits. All directory links work with JavaScript disabled. Each tool loads its own bundle. The tokenizer, the regex search and PDF processing run in workers, and Markdown loads Mermaid only for diagrams.

```
public/
  index.html    page markup, including the tiled SVG background
  styles.css    theme tokens (light, dark, system) and layout
  theme.js      applies a saved theme choice before first paint
  app.js        theme switch, heading decode, lit-tile flicker
  favicon.svg
  .htaccess     HTTPS and www redirects, security headers, caching
```

## Keyboard navigation

Press `/` on the directory to focus search. Press ↓ to move into the filtered grid, use the arrow keys to explore tools and apps, and press Enter to open the focused link. Pressing Enter in search opens the first result.

Use **Find all tools**, ⌘K or Ctrl+K on any page to search the browser tools and the public apps. Escape closes the finder and returns focus to your last control.

## Shortcuts and offline use

Search and the finder include the same public apps. A standalone app can link to `/#find` to open the finder. The account switcher remains separate. Stars pin items to the directory, and up to four recent entries use local storage. Only catalog identifiers are recorded. Opening a shared link does not create a recent entry.

Choose **Save tools offline** to download the static toolbox, including optional diagram and tokenizer bundles. This is opt-in to avoid a large download for occasional visitors. Apps, sign-in and document sharing need a connection. The service worker only writes its build-time list of anonymous static resources during installation. An update replaces the previous cache after the old tabs close. Clearing site data removes downloads and shortcuts.

## Public links

Set two GitHub Actions secrets in the `prod` environment and run Deploy on main. Only list public apps that support sign-in. Order in the array is display order. The links are public, so keep private addresses, tokens and account details out of both values.

- `PUBLIC_APPS_JSON` is a nonempty JSON array. Each entry has a name, description and HTTPS URL at the root of a direct subdomain. Optional icon names are `grid` (default), `label`, `train`, `gift` and `map`.
- `APP_SWITCHER_URL` is the public HTTPS sign-in destination.

Invalid settings stop deployment before SSH setup. The picker uses plain anchors and locally drawn icons. It makes no requests to the apps before a visitor chooses one.

## Local preview

Use Node 24 and the pinned pnpm version. The build uses synthetic app links. Deploy replaces them in the tested artifact.

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm test
pnpm run build
pnpm exec playwright-core install --only-shell chromium
node scripts/browser.mjs
node scripts/offline.test-browser.mjs
```

Serve `dist/` with Apache and allow the included rewrite and header directives. Tool paths, including `/markdown/s/{code}` and `/toon/s/{code}`, require the rewrites. The browser checks intercept requests and use fixtures for the two origins. Name tools to check only those, as in `node scripts/browser.mjs json csv`.

## Adding a tool

Add a line to `scripts/tools.mjs`, then `tools/<slug>.html` for the markup and `tools/<slug>.ts` for the code. The build derives the page, its route, the directory links, the offline copy and the live check from that line. Export `check(page, requests)` from `scripts/<slug>.mjs` for the browser checks. An optional `checkOffline(page)` runs without a network.

Tool pages and their workers can only contact this site. `public/.htaccess` makes one exception for the pages that open saved documents.

## Moving results between tools

**Open in…** opens another tool in a new tab and hands it the result. The new tab asks for the data and the first tab answers. Each checks the other window and the origin, so nothing goes through a URL, storage or a server. The new tab accepts one hand-off and then drops its link to the first.

- `openIn(button, slugs, read)` from `tools/lib/transfer.ts` adds the menu after a button. `read` returns `{ text }` or `{ files }`, or a promise of one.
- `receive(load)` accepts a hand-off. Give the tool a `takes` line in `scripts/tools.mjs` so menus can describe it.

## Mask tool

Mask swaps private details for labels such as `[NAME 1]`, then swaps the originals back into a reply. It finds emails, phone numbers, card numbers, IP addresses, web links, IBANs and US Social Security numbers by pattern. Names are only suggested. It can miss details, so the page never calls the result anonymous.

- A worker holds the originals until the session is cleared or the tab closes. The page warns before closing while there are any.
- A label never changes meaning during a session. Spellings of one value share a label, and the most common spelling comes back.
- Overlapping matches become one label. Text that already looks like a label is masked too, so it cannot be mixed up with ours.
- Restoring accepts labels with other case, escaped or missing brackets, bold and possessives. It leaves anything unclear alone and lists it.
- `tools/lib/private-details.ts` finds the details and `tools/lib/mask.ts` keeps the labels. Input can be hostile, so keep every search linear. `tests/mask.test.mjs` checks that.

## Regex tool

Matching runs in a worker that stores two offsets per match and reads capture groups again on demand. The page restarts the worker when a pattern stops responding for ten seconds. The editors and the results table only draw their visible rows. Files can be up to 200 MB, and a search keeps the first 5,000,000 matches. CSV and list exports stop at 256 MB of UTF-8, including quoting and separators. Overlapping captures can produce much more output than the input file size.

CodeMirror sits in a shadow root because the site's policy blocks the style tags it would otherwise add.

## Text tool

The steps run in a worker, in order, on lines without their line breaks. The text and the result cross between the page and the worker in pieces, so long text does not hold up the page. A change while the worker is busy replaces the worker, and a step that stays silent for ten seconds is stopped. Copy, Download and Open in… wait for the result of the current text and steps.

- Files can be up to 100 MB, in UTF-8 or in UTF-16 with a byte order mark. A result stops at 200 million characters.
- A final newline stays as it was. A file or hand-off keeps the kind of line break it starts with. Pasted text uses `\n`.
- Keep one column follows CSV quoting for commas, semicolons and tabs. When the quotes do not add up, it reads each line on its own.
- Find and replace works on one line at a time. Plain replacements are literal. With a regular expression, `$1` inserts a group, and `\n` and `\t` insert a line break and a tab.

## OCR tool

The OCR page reads printed English from images locally. PDF users can choose **Pages & extract**, extract whole pages as PNG and send them to OCR. The text stays editable for proofreading, and Open in… passes the edited result to Text, Mask, Regex or Tokens. Clear session removes it. The recognizer handles one image at a time and scales large images to at most 12 megapixels and 5,000 pixels per side. A batch accepts up to 50 images and 100 MB.

The initial read downloads about 4.5 MB with gzip, including the 2.95 MB English model. The opt-in offline copy includes these assets. Tesseract.js runs in a same-origin worker, loads a portable WebAssembly core from the static build and reads the model from `/assets/eng.traineddata.gz`. Its own IndexedDB cache is disabled. The engine ships with prebuilt browser assets, so pnpm skips its optional fundraising postinstall.

## PDF tool

Compression recompresses the JPEG and plain RGB or gray images inside a PDF and leaves everything else in place. Pages are never turned into pictures. That includes lossless images stored with PNG or TIFF prediction. Images in other formats stay as they are. The page tools copy pages between files and drop the content of pages that were removed. Files can total 200 MB and 2,000 pages.

- PDF.js draws the previews and pdf-lib (the maintained `@cantoo/pdf-lib` fork) edits the files. Both run in workers that start from the page's own bundle.
- The page loads its fonts, character maps and image decoders in one file before it says it is ready. After that it makes no requests, which `scripts/pdf.mjs` checks.
- The page has its own security policy in `public/.htaccess`. It allows no other origin.
- Files, names and passwords stay in memory. Exports keep the restrictions of every contributing document and keep the password unless the visitor turns that off. Files with different passwords must be opened separately.

`tools/pdf/` holds the whole tool and imports only its own files and npm packages, which a test enforces. To move it to its own site, take these with it:

- `tools/pdf/`, `tools/pdf.html`, `tests/pdf.test.mjs` and `scripts/pdf.mjs`
- `@cantoo/pdf-lib`, `fflate` and `pdfjs-dist` from `package.json`
- the `pdfData()` plugin from `scripts/build.mjs`
- the `pdf.html` policy from `public/.htaccess`

A new site needs a `<main data-tool="pdf">` around the markup, the color tokens, and the `.stack`, `.actions`, `.panel` and button styles.

## PDF Compare tool

`/pdfcompare` lists what changed between two versions of a PDF and shows both beside the list. It compares the text layer, word by word, so it does not see changes to pictures, signatures, form entries, comments or formatting, and a scan needs OCR first. The page says so under each comparison. The two files can total 200 MB and 2,000 pages.

- Long texts are first lined up by phrases that occur once in both, then compared in between. This runs in a worker. Two 240-page files took about six seconds in testing, most of it reading.
- Text that moved is one entry, and an edit inside it is another. Clause numbers are compared separately and listed as **Renumbered**, which starts turned off but is always counted in the headline. Only a number with punctuation before a capital letter at the start of a paragraph counts as a clause number, so an amount is never hidden there.
- Headers and footers that come back on at least half of the pages are compared once. Page numbers are left out. Other numbers there are kept.
- Curly and straight quotes, kinds of hyphens, ligatures and words split at the end of a line count as the same.
- PDF.js reports the width of a run of text, not of each word. Highlights share that width out with a similar font, so an edge can be off by a few points.

`tools/pdfcompare/` holds the whole comparison and imports only its own files, `diff` and types from `pdfjs-dist`, which a test enforces. `tools/pdfcompare.ts` is this site's page around it: opening files, passwords and limits. To use it in another app, copy the folder and pass it two open PDF.js documents:

```ts
const view = pdfCompare(element, { worker: () => new CompareWorker(), draw });
await view.compare({ doc: original, name: 'v1.pdf' }, { doc: revised, name: 'v2.pdf' });
```

- `worker` starts `worker.ts`. This site bundles it with `?worker&inline` because its policy only allows `blob:` workers. An app that allows its own origin can use `?worker`. The files import each other with `.ts` extensions, so TypeScript needs `allowImportingTsExtensions`.
- `draw(doc, index, pixels)` resolves to `{ canvas }` with the page drawn at about that many pixels. `index` counts from zero.
- `compare()` resolves to the changes and throws a `CompareError` with a message for the reader when a file has no text. `text()` gives the listed changes as plain text. `destroy()` removes everything it added. Closing the documents is up to the app.
- The colors come from `--text`, `--text-muted`, `--tile`, `--bg` and `--accent`. Set `--pc-text` and the other `--pc` tokens in `style.css` to replace them.
- For a list without the viewer, call `readWords()` and `compareWords()`. Neither needs a page to run in.

## Images tool

Photos are decoded by the browser, then resized and encoded in workers with the Squoosh codecs (`@jsquash/*`), so copies come from the same encoders in every browser. A codec loads when its format is first used. AVIF is much larger and slower than the others.

- Copies are 8-bit sRGB. Wide colors are converted, HDR effects are lost and only the first frame of an animation is kept.
- Copies carry no metadata by default. When it is kept, `tools/images/metadata.ts` writes the original Exif into JPEG, WebP or PNG with a normal orientation, the new size and no embedded preview. AVIF copies cannot hold it. Captions and XMP are never copied.
- The quality slider follows the JPEG scale. AVIF values are remapped to look about the same.
- "Fit each under" searches for the highest quality up to 90 that fits. It never changes the dimensions, and says so when nothing fits.
- Only small previews and the finished copies stay in memory. When any open picture is over 24 megapixels, images are processed one at a time.
- Of the scripts served on their own, only `image-worker` may run WebAssembly. The two PDF pages have their own rule. `public/.htaccess` matches them by name, so keep those names in step.
- `tools/images/avif-licenses.txt` holds the libavif and libaom terms, which the package leaves out.

## Inspect tool

Inspect names a file's type from its contents, compares that with its name, lists private details and calculates checksums. It never calls a file safe. "No private details found" only covers the places it checks: Exif, XMP, IPTC and PNG text in pictures (Exif only in TIFF), the properties, comments and hidden parts of Office and OpenDocument files, and the properties, comments, attachments and scripts of PDFs.

- `tools/lib/exif.ts` is shared with other tools and has no dependencies. Damaged offsets lose a field instead of throwing.
- ZIP-based files are read one entry at a time with a limit on the unpacked size. XML is searched as text and never added to a page.
- Checksums read 1 MB at a time in one worker each, so files of several GB work. Only the selected file, and files of equal size that could be copies, are read in full.
- PDFs over 200 MB are not opened, and only the first 128 MB of a picture is searched. A check that takes over a minute is stopped.
- Tests build tiny headers. Never add a real program or malware sample.

## QR codes tool

Codes are drawn on the page as you type, with medium error correction, or low when only that fits. PNG files use whole pixels per module and are at least 1200 pixels wide. Wi-Fi details follow the format Android writes, and contacts are vCard 3.0.

Images are read in a worker. The `qr` package finds every code in an image and retries at other sizes. `jsqr` runs only when that finds nothing, because it also knows kanji codes. Images over 4096 pixels a side are scaled down first.

A link that was read shows its real host in bold, with a note when the address is misleading. Only http and https links can be opened, in a new tab without a link back. Camera scanning is left out because the site's policy blocks the camera.

## Publishing documents

Inputs stay in the current tab unless the visitor chooses to share a Markdown or TOON document. A saved link reads title and content from bherila.net without credentials. Saving opens a first-party confirmation window on that site. Each window checks the other window and origin before exchanging the draft or saved code. Account details and session cookies stay on the publishing site. Never include real documents or share codes in tests.

## Deploy

Every push to `main` runs `.github/workflows/deploy.yml`. It tests and stages a private Laravel release, runs database migrations, copies public assets and entry points to the document root with rsync over SSH, then checks the live pages. See [deployment and recovery](server/README.md#deployment) before configuring a new host. The workflow reads these secrets from the `prod` environment:

| Secret | Value |
|---|---|
| `SSH_HOST` | web host name |
| `SSH_USERNAME` | account user name |
| `SSH_PRIVATE_KEY` | dedicated deploy key (Ed25519) |
| `SSH_KNOWN_HOSTS` | pinned host keys (`ssh-keyscan` output) |

## Color presets

The color tool previews the eight UI accents in both modes. Refresh the 11 accent values per mode from a checkout of the UI project by running `node scripts/import-accents.mjs ../ui/css/accents.css`. Review the generated values and run `node --test tests/color.test.mjs`. The samples use the card and text foreground colors of the shared UI. The contrast check uses relative sRGB luminance and unrounded WCAG AA thresholds.
