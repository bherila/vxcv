<?php

namespace App\Http\Controllers;

use BWH\Auth\OAuth\OAuthClient;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;

final class AdminSessionController
{
    public function login(Request $request, OAuthClient $client): RedirectResponse
    {
        $request->session()->invalidate();

        return $client->redirect($request);
    }

    public function callback(Request $request, OAuthClient $client): RedirectResponse
    {
        $identity = $client->identityFromCallback($request);
        abort_if($identity->emailVerified === false || $identity->credentialVersion === null
            || $identity->recoveryEpoch === null, 403);

        $request->session()->regenerate(true);
        $request->session()->put('admin', [
            'subject' => $identity->subject,
            'version' => $identity->credentialVersion,
            'epoch' => $identity->recoveryEpoch,
            'expires' => now()->addMinutes(config('session.lifetime'))->timestamp,
        ]);

        return new RedirectResponse('/admin/analytics');
    }

    public function logout(Request $request): RedirectResponse
    {
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return new RedirectResponse('/');
    }
}
