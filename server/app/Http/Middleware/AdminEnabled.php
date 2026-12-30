<?php

namespace App\Http\Middleware;

use BWH\Auth\OAuth\OAuthClient;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class AdminEnabled
{
    public function handle(Request $request, Closure $next): Response
    {
        // Fail closed before starting a session, including on a partial rollout.
        $enabled = config('tools.usage') && OAuthClient::isConfigured()
            && filled(config('bherila-auth.oauth_client.client_secret'));
        $response = $enabled ? $next($request) : response('Not found', 404);
        $response->headers->set('Cache-Control', 'private, no-store');
        $response->headers->set('X-Robots-Tag', 'noindex, nofollow');
        $response->headers->set('Referrer-Policy', 'no-referrer');

        return $response;
    }
}
