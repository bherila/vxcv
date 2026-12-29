<?php

use Illuminate\Foundation\Application;

return Application::configure(basePath: dirname(__DIR__))
    // Plain routes, without the web group's sessions, XSRF or cookie encryption.
    ->withRouting(
        using: static fn () => require __DIR__.'/../routes/web.php',
        commands: __DIR__.'/../routes/console.php',
    )
    ->withMiddleware()
    ->withExceptions()
    ->create();
