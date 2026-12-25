# vxcv

App picker for [vxcv.com](https://vxcv.com). Deployment fills a static HTML template. The links work with JavaScript disabled.

```
public/
  index.html    page markup, including the tiled SVG background
  styles.css    theme tokens (light, dark, system) and layout
  theme.js      applies a saved theme choice before first paint
  app.js        theme switch, heading decode, lit-tile flicker
  favicon.svg
  .htaccess     HTTPS and www redirects, security headers, caching
```

## Public links

Set two GitHub Actions secrets in the `prod` environment and run Deploy on main. Only list public apps that support sign-in. Order in the array is display order. The links are public, so keep private addresses, tokens and account details out of both values.

- `PUBLIC_APPS_JSON` is a nonempty JSON array. Each entry has a name, description and HTTPS URL at the root of a direct subdomain. Optional icon names are `grid` (default), `label`, `train`, `gift` and `map`.
- `APP_SWITCHER_URL` is the public HTTPS sign-in destination.

Invalid settings stop deployment before SSH setup. The picker uses plain anchors and locally drawn icons. It makes no requests to the apps before a visitor chooses one.

## Local preview

Use Node 24. The example below renders synthetic links in a temporary copy and leaves the template unchanged.

```sh
node --test scripts/render.test.mjs
preview="$(mktemp -d)"
cp -R public/. "$preview/"
node --input-type=module > "$preview/index.html" <<'JS'
import { render } from './scripts/render.mjs';
const apps = [{name: 'Sketch', description: 'Draw together', url: 'https://sketch.example.test/'}];
console.log(render(JSON.stringify(apps), 'https://login.example.test/apps', 'example.test'));
JS
python3 -m http.server -b 127.0.0.1 -d "$preview" 8000
```

Then open http://localhost:8000. The `.htaccess` rules apply only on the production web server.

## Deploy

Every push to `main` runs `.github/workflows/deploy.yml`. It copies `public/` to the web host's document root with rsync over SSH, then checks the live page. The workflow reads these secrets from the `prod` environment:

| Secret | Value |
|---|---|
| `SSH_HOST` | web host name |
| `SSH_USERNAME` | account user name |
| `SSH_PRIVATE_KEY` | dedicated deploy key (Ed25519) |
| `SSH_KNOWN_HOSTS` | pinned host keys (`ssh-keyscan` output) |
