<?php

use App\Http\Controllers\AdminSessionController;
use App\Http\Controllers\AnalyticsController;
use App\Http\Controllers\PageController;
use App\Http\Middleware\AdminEnabled;
use App\Http\Middleware\RequireAdminGrant;
use Illuminate\Support\Facades\Route;

Route::prefix('admin')->middleware([AdminEnabled::class, 'web'])->group(function () {
    Route::get('login', [AdminSessionController::class, 'login']);
    Route::get('callback', [AdminSessionController::class, 'callback']);
    Route::post('logout', [AdminSessionController::class, 'logout']);
    Route::get('/', AnalyticsController::class)->middleware(RequireAdminGrant::class);
    Route::get('analytics/{tool?}', AnalyticsController::class)->middleware(RequireAdminGrant::class);
});

Route::get('/{slug?}', PageController::class)->where('slug', 'index\\.html|[a-z0-9-]+');
