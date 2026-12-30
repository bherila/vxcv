<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('location_usages', function (Blueprint $table) {
            $table->date('day');
            $table->string('tool', 64);
            $table->char('country', 2);
            $city = $table->string('city', 96);
            if (Schema::getConnection()->getDriverName() !== 'sqlite') {
                $city->collation('utf8mb4_bin');
            }
            $table->unsignedBigInteger('opens');
            $table->primary(['day', 'tool', 'country', 'city']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('location_usages');
    }
};
