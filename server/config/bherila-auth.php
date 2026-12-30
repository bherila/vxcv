<?php

// Only the private release on the host receives the dedicated client.
$file = base_path('admin-client.json');
$client = is_file($file) ? json_decode(file_get_contents($file), true) : [];

return [
    'routes' => [
        'enabled' => false,
        'confirm_password' => false,
        'passkeys' => false,
        'password_resets' => false,
        'change_password' => false,
        'two_factor' => false,
    ],
    'oauth_client' => [
        'provider' => 'bherila',
        'base_url' => 'https://id.bherila.net',
        'client_id' => $client['id'] ?? null,
        'client_secret' => $client['secret'] ?? null,
        'redirect_uri' => 'https://vxcv.com/admin/callback',
        'scope' => 'identity:read',
        'authorize_path' => '/oauth/authorize',
        'token_path' => '/oauth/token',
        'identity_path' => '/api/oauth/user',
    ],
];
