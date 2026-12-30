# Tool pages and usage totals

The server uses Laravel 13, PHP 8.5 with PDO MySQL, and MariaDB. Build and publish the Vite site as described in the root README. Point `VXCV_DIST` to the resulting directory. Laravel needs `tool-slugs.json` (a JSON array of tool slugs) and the generated HTML documents there. Only deployed build output belongs in this directory. The Blade view emits that trusted markup verbatim. No visitor input is interpreted as HTML or Blade.

Route GET and HEAD requests for `/`, `/index.html`, `/privacy`, `/terms` and the tool slugs through `server/public/index.php`. Keep shared-document URLs and static assets on the static handler. Apply per-page security headers to the corresponding public paths. Bypass shared HTML caching for navigations when collecting counts. The service worker still saves generic HTML for offline use.

## Deployment

The cPanel deployment stages each build in `~/vxcv-site/releases/<run>-<attempt>`. A symlink at `~/vxcv-site/current` selects the active release. Only the small `vx-*.php` entry points and static files belong in `public_html`. The workflow checks the live routes and the online response header. If verification fails, it moves `public_html/vx-index.php` to `~/vxcv-site/disabled-index.php` to restore static routing. A successful redeploy re-enables online pages.

On first install the workflow looks for a private `~/vxcv-site/.env`. If absent, a fresh install serves all pages with counting disabled and no opt-in control. An enabled installation will stop deployment if this file goes missing. To initialize via the account’s cPanel API, run `cd ~/vxcv-site/current && /opt/cpanel/ea-php85/root/usr/bin/php provision.php "$HOME/vxcv-site"` once, then redeploy. It creates a dedicated database and user with the suffix `_vxstats` and generates credentials on the host. If the API is unavailable, create the database and user in cPanel, grant SELECT, INSERT, UPDATE, DELETE, CREATE, INDEX and ALTER on that database, populate the file with mode 600, and rerun the deployment. Keep all credentials out of Git and workflow logs. The workflow attempts to install an hourly pruning job. If the host disables crontab, use the cPanel cron interface instead.

Keep the whole application outside the public document root. A front controller may require the PHP entry point by absolute path. Install production dependencies with `composer install --no-dev --no-interaction --prefer-dist --optimize-autoloader` from this directory. Populate a private `.env` from `.env.example`, including a stable random `APP_KEY` generated with `php artisan key:generate`. The PHP user needs write access to `bootstrap/cache`, `storage/framework/views` and `storage/logs`. Run `php artisan migrate --force` before switching traffic. Keep the environment file and database outside the release directory between deployments.

Run `php artisan usage:prune` from this directory daily just after midnight UTC. It removes completed days’ estimator registers and deletes totals older than a year. New rows also trigger cleanup as a fallback.

## Reports

Run `php artisan usage:daily` for today, or `php artisan usage:daily 2026-12-29` for a specific UTC day. The private Blade dashboard at `/admin/analytics` compares 7, 30 or 90 UTC days (including today) with the previous period. Choose a tool for its daily estimates. The dashboard only reads existing aggregate rows.

### Enable admin access

1. Create a dedicated confidential **vxcv Admin** client in Auth Manager at `https://id.bherila.net`. Use authorization code with PKCE, scope `identity:read` and the exact callback `https://vxcv.com/admin/callback`. Require explicit assignment and grant this client only to intended administrators.
2. Set `VXCV_ADMIN_CLIENT_ID` and `VXCV_ADMIN_CLIENT_SECRET` as GitHub Actions secrets in the repository’s `prod` environment. Run Deploy on main. The workflow streams them to a private file on the host, outside the public site and build artifacts.
3. Visit `https://vxcv.com/admin/analytics`. Auth Manager verifies the grant on every report view. Revoking a grant ends access on the next view. An unavailable status check withholds the report. Sign out ends the local session. Sessions expire after 30 minutes or on deployment.
4. To disable the dashboard, remove either secret and redeploy. With either value missing or counting disabled, admin routes return 404 without starting a session. The public tools continue to work.

The admin routes use a secure session cookie scoped to `/admin` and encrypted file sessions under the release’s private storage directory. Admin responses are marked private and excluded from offline storage. The public page routes remain sessionless.

### Country and city counts

Enable [Cloudflare IP geolocation](https://developers.cloudflare.com/network/ip-geolocation/) for `CF-IPCountry`.
On the tool host, use a [request header transform](https://developers.cloudflare.com/rules/transform/request-header-modification/reference/fields-functions/)
to **set** `X-VXCV-City` from `ip.src.city`, replacing any inbound value. Keep the origin behind
the proxy. These approximate labels are for reporting only. Requests that bypass the proxy
can supply unreliable headers. No database of IP addresses or client-side location request is needed.

Each qualifying open atomically increments one `location_usages` count per UTC day, tool,
country and city alongside the existing totals. Blank fields mean unavailable. A city requires a
country. These rows have no visit timestamps, identifiers or browser estimates. The same one-year
pruning policy applies. The dashboard ranks the top ten countries and cities across the selected
tools and dates. Shares use all opens, including those before collection started. Same-named
cities in the same country count together. VPNs and network routing can affect the estimate.

### Reading the numbers

* Opens count successful tool page navigations that reach PHP. Browsers omitting fetch metadata, automated checks, offline hits, shared document links, service worker installation requests, prefetching and non-tool pages are excluded. This is a directional count. A reload can count again.
* Opted-in opens include a valid random browser cookie set only by enabling the preference on the privacy page. Do Not Track and Global Privacy Control disable identifier processing even when a cookie exists. The browser does not refresh the 30-day expiration during visits.
* Estimated opted-in browsers use a 1,024-register HyperLogLog per tool per day with a keyed digest scoped to that tool and UTC date. The typical relative error is about 3% for large sets. Each register stores a maximum rank. No per-visit row, browser identifier, cookie hash, address, URL, filename or document enters the counter table. The estimates describe the consenting sample only. They cannot be added across tools or days to count people.
* Tool pages render without a session. Counting runs after the response and never produces an additional client request. Database errors leave the tools available and cause undercounting.

For focused tests, install Composer dev dependencies and run `vendor/bin/phpunit --filter UsageTest` here with PDO SQLite. Tests force an in-memory database. The browser check in `scripts/consent.mjs` uses a fresh HTTPS context and verifies cookie creation, deletion and privacy signal handling.
