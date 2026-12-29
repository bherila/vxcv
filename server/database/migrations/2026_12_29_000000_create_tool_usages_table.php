<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('tool_usages', function (Blueprint $table) {
            $table->id();
            $table->date('day');
            $table->string('tool', 64);
            $table->unsignedBigInteger('opens')->default(0);
            $table->unsignedBigInteger('opted_in_opens')->default(0);
            $table->unsignedBigInteger('estimated_browsers')->default(0);
            $table->binary('registers', 1024)->nullable();
            $table->unique(['day', 'tool']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('tool_usages');
    }
};
