#!/usr/bin/env bash
# Run as the cPanel account, never from the public directory.
set -euo pipefail
umask 077
root="$HOME/vxcv-site"
php=/opt/cpanel/ea-php85/root/usr/bin/php
release="$1"
[[ "$release" =~ ^[0-9]+-[0-9]+$ ]]
cd "$root/releases/$release"
test -x "$php"
test -s dist/tool-slugs.json
test -s dist/tool-names.json
test -s admin-client.next
test -s dist/index.html
test -s vendor/autoload.php
mkdir -p bootstrap/cache storage/logs storage/framework/{cache,sessions,views}
mode="$2"
case "$mode" in
  enabled)
    test -s "$root/.env"
    grep -q 'id="count-browsers"' dist/privacy.html
    ln -s "$root/.env" .env
    ;;
  disabled)
    # A fresh host can serve pages before the dedicated database exists.
    # Never downgrade an existing installation on a missing private file.
    test ! -e "$root/.env"
    test ! -L "$root/current/.env"
    grep -q 'id="usage-disabled"' dist/privacy.html
    "$php" -r 'echo "APP_ENV=production\nAPP_DEBUG=false\nAPP_URL=https://vxcv.com\nCACHE_STORE=array\nSESSION_DRIVER=array\nUSAGE_ENABLED=false\nAPP_KEY=base64:", base64_encode(random_bytes(32)), "\n";' >.env
    ;;
  *) exit 1 ;;
esac
# Keep connection details out of logs, including in the event of an exception.
prepare_release() {
  if [[ "$mode" == enabled ]]; then
    "$php" artisan migrate --force --no-interaction || return 1
    "$php" artisan usage:prune || return 1
    "$php" artisan usage:daily >/dev/null || return 1
  fi
  "$php" artisan view:cache
}
if ! prepare_release >"$root/migration.log" 2>&1; then
  echo 'Site preparation failed. Check the private migration.log on the host.' >&2
  exit 1
fi
# A day with no visits still needs to discard the previous day's sketches.
if [[ "$mode" == enabled ]] && command -v crontab >/dev/null; then
  job='15 * * * * cd "$HOME/vxcv-site/current" && /opt/cpanel/ea-php85/root/usr/bin/php artisan usage:prune >/dev/null 2>&1 # JOB:vxcv-usage-prune'
  trap 'rm -f cron.previous cron.error' EXIT
  if crontab -l >cron.previous 2>cron.error || grep -qi 'no crontab' cron.error; then
    if ! grep -Fq '# JOB:vxcv-usage-prune' cron.previous; then
      { cat cron.previous; printf '\n%s\n' "$job"; } | crontab - || echo "Please enable usage:prune in the control panel."
    fi
  else
    echo 'Could not read crontab. Cleanup will run on the first visit each day.'
  fi
  rm -f cron.previous cron.error
  trap - EXIT
fi
# Private releases share one client file, so old releases never retain rotated secrets.
mv -f admin-client.next "$root/admin-client.json"
ln -s "$root/admin-client.json" admin-client.json
ln -s "$root/releases/$release" "$root/next-$release"
mv -Tf "$root/next-$release" "$root/current"
