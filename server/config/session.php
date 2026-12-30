<?php

// Only the admin routes start a session. Each release has private session storage.
return [
    'driver' => env('APP_ENV') === 'testing' ? 'array' : 'file',
    'lifetime' => 30,
    'expire_on_close' => true,
    'encrypt' => true,
    'cookie' => '__Secure-vxcv-admin',
    'path' => '/admin',
    'domain' => null,
    'secure' => true,
    'http_only' => true,
    'same_site' => 'lax',
];
