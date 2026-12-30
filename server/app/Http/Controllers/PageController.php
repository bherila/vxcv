<?php

namespace App\Http\Controllers;

use App\Models\ToolUsage;
use App\UsageLocation;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Throwable;

use function Illuminate\Support\defer;

final class PageController
{
    public function __invoke(Request $request, string $slug = 'index'): Response
    {
        $dist = config('tools.dist');
        $slug = $slug === 'index.html' ? 'index' : $slug;
        $tool = ! in_array($slug, ['index', 'privacy', 'terms'], true);
        if ($tool) {
            $slugs = json_decode(file_get_contents($dist.'/tool-slugs.json'), true, flags: JSON_THROW_ON_ERROR);
            abort_unless(in_array($slug, $slugs, true), 404);
        }

        $path = $dist.'/'.$slug.'.html';
        abort_unless(is_file($path), 404);
        $response = response()->view('page', ['html' => file_get_contents($path)]);
        $response->headers->set('Cache-Control', 'no-store, private');
        $response->headers->set('X-VXCV-Page', 'online');

        $usage = config('tools.usage');
        $response->headers->set('X-VXCV-Usage', $usage ? 'enabled' : 'disabled');
        if ($usage && $tool && $this->isNavigation($request)) {
            $day = now('UTC')->toDateString();
            $browser = $this->consentId($request);
            $location = UsageLocation::fromRequest($request);
            defer(static function () use ($day, $slug, $browser, $location) {
                try {
                    ToolUsage::record($day, $slug, $browser, $location);
                } catch (Throwable) {
                    // Analytics cannot block tools or put SQL parameters into logs.
                    error_log('vxcv usage counters unavailable.');
                }
            });
        }

        return $response;
    }

    private function isNavigation(Request $request): bool
    {
        return $request->isMethod('GET')
            && $request->header('Sec-Fetch-Mode') === 'navigate'
            && $request->header('Sec-Fetch-Dest') === 'document'
            && ! $request->hasHeader('Purpose')
            && ! $request->hasHeader('Sec-Purpose')
            && ! $request->hasHeader('X-Moz')
            && ! preg_match('/bot|spider|crawler|monitor|headless|lighthouse|uptime/i', (string) $request->userAgent());
    }

    private function consentId(Request $request): ?string
    {
        if ($request->header('DNT') === '1' || $request->header('Sec-GPC') === '1' || ! config('app.key')) {
            return null;
        }

        $id = $request->cookie('__Host-vxcv-count');

        return is_string($id) && preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/D', $id)
            ? $id : null;
    }
}
