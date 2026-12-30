<?php

use Illuminate\Foundation\Application;

return Application::configure(basePath: dirname(__DIR__))
    // Only the admin group opts into sessions and CSRF protection.
    ->withRouting(
        using: static fn () => require __DIR__.'/../routes/web.php',
        commands: __DIR__.'/../routes/console.php',
    )
    ->withMiddleware()
    ->withExceptions()
    ->create();
