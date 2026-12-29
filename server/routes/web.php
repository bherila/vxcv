<?php

use App\Http\Controllers\PageController;
use Illuminate\Support\Facades\Route;

Route::get('/{slug?}', PageController::class)->where('slug', 'index\\.html|[a-z0-9-]+');
