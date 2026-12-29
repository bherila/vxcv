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
$call = function (string $method, array $args) use ($uapi, $account, $root): void {
    $command = [$uapi, '--user='.$account, '--output=json', 'Mysql', $method];
    foreach ($args as $key => $value) {
        $command[] = $key.'='.$value;
    }
    $log = $root.'/provision.log';
    $process = proc_open($command, [
        0 => ['file', '/dev/null', 'r'],
        1 => ['pipe', 'w'],
        2 => ['file', $log, 'w'],
    ], $pipes);
    if (!$process) {
        exit(1);
    }
    $output = stream_get_contents($pipes[1]);
    fclose($pipes[1]);
    $exit = proc_close($process);
    $data = json_decode($output, true);
    $result = $data['result'] ?? $data;
    if ($exit !== 0 || (int) ($result['status'] ?? 0) !== 1) {
        // The response can contain account details. Expose only a fixed
        // category in Actions. The private file is readable by the owner.
        $errors = file_get_contents($log)."\n".(!empty($result['errors'])
            ? json_encode($result['errors']) : $output);
        if (isset($args['password'])) {
            $errors = str_replace($args['password'], '[redacted]', $errors);
        }
        file_put_contents($log, $errors, LOCK_EX);
        $reason = match (true) {
            (bool) preg_match('/already exists|already in use/i', $errors) => 'name unavailable',
            (bool) preg_match('/quota|maximum number|exceeded/i', $errors) => 'account limit',
            (bool) preg_match('/permission|denied|authori[sz]|not allowed|disabled/i', $errors) => 'access restricted',
            (bool) preg_match('/prefix|invalid name/i', $errors) => 'naming rules',
            (bool) preg_match('/password/i', $errors) => 'password requirements',
            ! is_array($result) => 'unexpected CLI output',
            default => 'API error',
        };
        fwrite(STDERR, "cPanel declined $method ($reason). Check private vxcv-site/provision.log.\n");
        exit(1);
    }
    unlink($log);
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
