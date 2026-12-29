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
test -s dist/index.html
test -s vendor/autoload.php
mkdir -p bootstrap/cache storage/logs storage/framework/{cache,sessions,views}
if ! test -s "$root/.env"; then
  "$php" provision.php "$root"
fi
ln -sf "$root/.env" .env
# Keep connection details out of logs, including in the event of an exception.
prepare_release() {
  "$php" artisan migrate --force --no-interaction &&
  "$php" artisan usage:prune &&
  "$php" artisan usage:daily >/dev/null &&
  "$php" artisan view:cache
}
if ! prepare_release >"$root/migration.log" 2>&1; then
  echo 'Site preparation failed. Check the private migration.log on the host.' >&2
  exit 1
fi
# A day with no visits still needs to discard the previous day's sketches.
if command -v crontab >/dev/null; then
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
ln -s "$root/releases/$release" "$root/next-$release"
mv -Tf "$root/next-$release" "$root/current"
