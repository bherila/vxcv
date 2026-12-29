<?php

return [
    'usage' => env('USAGE_ENABLED', true),
    'dist' => env('VXCV_DIST', is_file(base_path('dist/tool-slugs.json')) ? base_path('dist') : base_path('../dist')),
];
