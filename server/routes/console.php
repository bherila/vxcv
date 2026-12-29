<?php

use App\Models\ToolUsage;
use Illuminate\Support\Facades\Artisan;

Artisan::command('usage:daily {date? : UTC date, defaults to today}', function () {
    if (! config('tools.usage')) {
        $this->warn('Counting is disabled. Configure the private database and redeploy to enable reports.');

        return 1;
    }

    $day = $this->argument('date') ?? now('UTC')->toDateString();
    if (! preg_match('/^\d{4}-\d{2}-\d{2}$/D', $day) || ! checkdate((int) substr($day, 5, 2), (int) substr($day, 8), (int) $day)) {
        $this->error('Enter a UTC date in YYYY-MM-DD format.');

        return 1;
    }

    $this->info("Tool usage for $day UTC");
    $rows = ToolUsage::query()->where('day', $day)->orderByDesc('opens')->orderBy('tool')
        ->get(['tool', 'opens', 'opted_in_opens', 'estimated_browsers']);
    $this->table(['Tool', 'Opens', 'Opted-in opens', 'Estimated opted-in browsers'], $rows->toArray());
})->purpose('Report daily opens and estimated opted-in browsers by tool');

Artisan::command('usage:prune', function () {
    ToolUsage::prune();
})->purpose('Discard previous days’ sketches and totals older than one year');
