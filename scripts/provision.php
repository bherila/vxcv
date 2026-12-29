<?php

// First install only. Run in the private app directory on the hosting account.
// Never reuse or change another application's database or login.
if (PHP_SAPI !== 'cli' || $argc !== 2 || !is_dir($argv[1]) || file_exists($argv[1].'/.env')) {
    exit(1);
}
umask(0077);
$root = $argv[1];
$uapi = '/usr/local/cpanel/bin/uapi';
if (!is_executable($uapi)) {
    $uapi = trim((string) shell_exec('command -v uapi 2>/dev/null'));
}
if (!$uapi || !is_executable($uapi)) {
    fwrite(STDERR, "Set up the dedicated MariaDB database and private vxcv-site/.env in cPanel. No account API here.\n");
    exit(1);
}
$account = trim((string) shell_exec('id -un'));
if (!preg_match('/^[a-z0-9]{1,16}$/D', $account)) {
    exit(1);
}
$name = $account.'_vxstats';
$call = function (string $method, array $args) use ($uapi): void {
    $command = [$uapi, '--output=json', 'Mysql', $method];
    foreach ($args as $key => $value) {
        $command[] = $key.'='.$value;
    }
    $process = proc_open($command, [0=>['file','/dev/null','r'], 1=>['pipe','w'], 2=>['file','/dev/null','w']], $pipes);
    if (!$process) {
        exit(1);
    }
    $data = json_decode(stream_get_contents($pipes[1]), true);
    fclose($pipes[1]);
    if (proc_close($process) !== 0 || (int) ($data['result']['status'] ?? 0) !== 1) {
        fwrite(STDERR, "cPanel declined $method. Finish setup using the private installation files.\n");
        exit(1);
    }
};
// Keep staged state to resume a partially completed first installation.
$pending = $root.'/.pending';
if (!file_exists($pending)) {
    $values = ['password'=>'Vx7!'.bin2hex(random_bytes(24)), 'key'=>'base64:'.base64_encode(random_bytes(32))];
    if (file_put_contents($pending, json_encode($values)) === false) {
        exit(1);
    }
}
$values = json_decode(file_get_contents($pending), true, flags: JSON_THROW_ON_ERROR);
foreach ([
    'create_database'=>['name'=>$name],
    'create_user'=>['name'=>$name, 'password'=>$values['password']],
    'set_privileges_on_database'=>['user'=>$name, 'database'=>$name, 'privileges'=>'SELECT,INSERT,UPDATE,DELETE,CREATE,INDEX,ALTER'],
] as $method=>$args) {
    if (empty($values[$method])) {
        $call($method, $args);
        $values[$method] = true;
        if (!file_put_contents($pending, json_encode($values), LOCK_EX)) {
            exit(1);
        }
    }
}
$env = strtr(file_get_contents('.env.example'), [
    "APP_KEY=\n" => 'APP_KEY='.$values['key']."\n",
    'DB_DATABASE=vxcv' => 'DB_DATABASE='.$name,
    "DB_USERNAME=\n" => 'DB_USERNAME='.$name."\n",
    "DB_PASSWORD=\n" => 'DB_PASSWORD='.$values['password']."\n",
]);
if (!file_put_contents($root.'/.env.tmp', $env) || !rename($root.'/.env.tmp', $root.'/.env')) {
    exit(1);
}
unlink($pending);
