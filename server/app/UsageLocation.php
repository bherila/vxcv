<?php

namespace App;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Locale;

final readonly class UsageLocation
{
    private function __construct(public string $country, public string $city) {}

    public static function fromRequest(Request $request): self
    {
        // These are approximate analytics labels only. Never fall back to an IP or forward raw headers.
        $country = strtoupper($request->header('CF-IPCountry') ?? '');
        if (! preg_match('/^[A-Z]{2}$/D', $country) || in_array($country, ['XX', 'ZZ'], true)) {
            return new self('', '');
        }

        $city = trim($request->header('X-VXCV-City') ?? '');
        if (! preg_match("/^\p{L}[\p{L}\p{M} .’'ʻʼ-]{0,95}$/uD", $city)) {
            $city = '';
        }

        return new self($country, $city);
    }

    public function increment(string $day, string $tool): void
    {
        DB::table('location_usages')->upsert([[
            'day' => $day, 'tool' => $tool, 'country' => $this->country, 'city' => $this->city, 'opens' => 1,
        ]], ['day', 'tool', 'country', 'city'], ['opens' => DB::raw('opens + 1')]);
    }

    public static function report(array $tools, string $start, string $end): array
    {
        $base = DB::table('location_usages')->whereIn('tool', $tools)
            ->whereBetween('day', [$start, $end])->where('country', '<>', '');
        $countries = (clone $base)->selectRaw('country, SUM(opens) AS opens')
            ->groupBy('country')->orderByDesc('opens')->orderBy('country')->get();
        $cities = (clone $base)->where('city', '<>', '');

        return [
            'countries' => $countries->take(10)->mapWithKeys(static function ($row) {
                $label = class_exists(Locale::class) ? Locale::getDisplayRegion('und_'.$row->country, 'en') : null;

                return [($label && $label !== $row->country ? $label.' · ' : '').$row->country => (int) $row->opens];
            }),
            'countryOpens' => $countries->sum('opens'),
            'cityOpens' => (clone $cities)->sum('opens'),
            'cities' => $cities->selectRaw('country, city, SUM(opens) AS opens')
                ->groupBy('country', 'city')->orderByDesc('opens')->orderBy('city')->orderBy('country')
                ->limit(10)->get()->mapWithKeys(fn ($row) => [$row->city.', '.$row->country => (int) $row->opens]),
        ];
    }
}
