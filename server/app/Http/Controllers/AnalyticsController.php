<?php

namespace App\Http\Controllers;

use App\Models\ToolUsage;
use App\UsageLocation;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\View\View;

final class AnalyticsController
{
    public function __invoke(Request $request, ?string $tool = null): View
    {
        $names = json_decode(file_get_contents(config('tools.dist').'/tool-names.json'), true, flags: JSON_THROW_ON_ERROR);
        abort_if($tool !== null && ! isset($names[$tool]), 404);

        $days = match ($request->query('days')) {
            '7' => 7,
            '90' => 90,
            default => 30,
        };
        $today = now('UTC')->toImmutable()->startOfDay();
        $first = $today->subDays($days - 1);
        $start = $first->toDateString();
        $end = $today->toDateString();

        $empty = ['opens' => 0, 'opted' => 0];
        $ranking = array_fill_keys(array_keys($names), $empty);
        $daily = [];
        for ($date = $first; $date <= $today; $date = $date->addDay()) {
            $daily[$date->toDateString()] = $empty + ['browsers' => null];
        }

        $tools = $tool === null ? array_keys($names) : [$tool];
        // Read totals and their breakdown from one snapshot, even while new opens arrive.
        [$rows, $locations] = DB::transaction(static fn () => [
            ToolUsage::query()->whereIn('tool', $tools)
                ->whereBetween('day', [$first->subDays($days)->toDateString(), $end])
                ->get(['day', 'tool', 'opens', 'opted_in_opens', 'estimated_browsers']),
            UsageLocation::report($tools, $start, $end),
        ]);

        $previous = 0;
        foreach ($rows as $row) {
            if ($row->day < $start) {
                $previous += $row->opens;

                continue;
            }

            $ranking[$row->tool]['opens'] += $row->opens;
            $ranking[$row->tool]['opted'] += $row->opted_in_opens;
            $daily[$row->day]['opens'] += $row->opens;
            $daily[$row->day]['opted'] += $row->opted_in_opens;
            // A browser estimate is meaningful only for one tool on one UTC day.
            if ($tool !== null && $row->opted_in_opens > 0) {
                $daily[$row->day]['browsers'] = $row->estimated_browsers;
            }
        }

        uasort($ranking, fn ($a, $b) => $b['opens'] <=> $a['opens']);
        $total = array_sum(array_column($daily, 'opens'));
        $opted = array_sum(array_column($daily, 'opted'));
        $opens = array_map(fn ($day) => $day['opens'], $daily);
        $peak = max($opens);
        $peakDay = array_search($peak, $opens, true);

        return view('analytics', compact(
            'names', 'tool', 'days', 'start', 'end', 'previous', 'daily', 'ranking', 'total', 'opted', 'peak', 'peakDay', 'locations'
        ));
    }
}
