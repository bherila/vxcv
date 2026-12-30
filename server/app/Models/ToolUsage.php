<?php

namespace App\Models;

use App\DailyEstimate;
use App\UsageLocation;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;

final class ToolUsage extends Model
{
    public $timestamps = false;

    public static function record(string $day, string $tool, ?string $browser, UsageLocation $location): void
    {
        $touched = DB::transaction(static function () use ($day, $tool, $browser, $location) {
            $key = compact('day', 'tool');
            // The unique key and row lock serialize simultaneous first opens.
            $touched = self::query()->upsert([array_merge($key, ['opens' => 1])], ['day', 'tool'], [
                'opens' => DB::raw('opens + 1'),
            ]);

            $location->increment($day, $tool);

            if ($browser === null) {
                return $touched;
            }

            $row = self::query()->where($key)->lockForUpdate()->firstOrFail();
            $row->opted_in_opens++;
            $row->registers = DailyEstimate::add($row->registers, $day, $tool, $browser);
            $row->estimated_browsers = min($row->opted_in_opens, DailyEstimate::count($row->registers));
            $row->save();

            return $touched;
        }, 3);

        // MariaDB reports one affected row on insert and two on update.
        // Also prune on the first tool opens in case the daily job was missed.
        if ($touched === 1) {
            self::prune();
        }
    }

    public static function prune(): void
    {
        $today = now('UTC')->startOfDay();
        self::query()->where('day', '<', $today->toDateString())->whereNotNull('registers')->update(['registers' => null]);
        $cutoff = $today->subYearNoOverflow()->toDateString();
        self::query()->where('day', '<', $cutoff)->delete();
        DB::table('location_usages')->where('day', '<', $cutoff)->delete();
    }
}
