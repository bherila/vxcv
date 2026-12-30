<?php

namespace App\Http\Middleware;

use BWH\Auth\OAuth\Session\ProviderIdentityStatusClient;
use BWH\Auth\OAuth\Session\ProviderSessionExpired;
use BWH\Auth\OAuth\Session\ProviderStatusUnavailable;
use Closure;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class RequireAdminGrant
{
    public function __construct(private readonly ProviderIdentityStatusClient $provider) {}

    public function handle(Request $request, Closure $next): Response
    {
        $admin = $request->session()->get('admin');
        if (! $admin || $admin['expires'] <= now()->timestamp) {
            $request->session()->forget('admin');

            return new RedirectResponse('/admin/login');
        }

        // Auth Manager checks explicit assignment to this client on every read.
        try {
            $status = $this->provider->status($admin['subject']);
        } catch (ProviderStatusUnavailable) {
            return response('Unable to verify access. Please try again later.', 503);
        } catch (ProviderSessionExpired) {
            $status = null;
        }

        if (! $status || $status->credentialVersion !== $admin['version'] || $status->recoveryEpoch !== $admin['epoch']) {
            $request->session()->invalidate();

            return response('Access denied. Sign in again with an authorized account.', 403);
        }

        return $next($request);
    }
}
