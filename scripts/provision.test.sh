#!/usr/bin/env bash
# Only run with a fake cPanel command on an isolated CI runner.
set -euo pipefail
test ! -x /usr/local/cpanel/bin/uapi
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT
export PATH="$sandbox:$PATH"
cat > "$sandbox/uapi" <<'FAKE'
#!/usr/bin/env bash
set -eu
test "$1" = "--user=$(id -un)"
test "$2" = --output=json
test "$3" = Mysql
echo "$4" >> calls
if [[ "$4" == create_user && ! -f retry ]]; then
  echo "permission denied: $6" >&2
  echo '{"result":{"status":0,"errors":["private detail"]}}'
  exit 1
fi
echo '{"result":{"status":1}}'
FAKE
chmod 700 "$sandbox/uapi"
cp server/.env.example scripts/provision.php "$sandbox"
cd "$sandbox"
if php provision.php "$sandbox" >output 2>&1; then exit 1; fi
grep -q 'access restricted' output
if grep -Eq 'private detail|password=' output || grep -q 'Vx7!' provision.log; then exit 1; fi
test ! -e .env
touch retry
php provision.php "$sandbox"
test "$(cat calls)" = $'create_database\ncreate_user\ncreate_user\nset_privileges_on_database'
test ! -e .pending && test ! -e provision.log
test "$(stat -c %a .env)" = 600
grep -q "^DB_DATABASE=$(id -un)_vxstats$" .env
grep -q '^APP_KEY=base64:.' .env
grep -q '^DB_PASSWORD=.' .env
