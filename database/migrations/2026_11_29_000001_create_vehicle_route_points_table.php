<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Breadcrumb history of accepted GPS fixes. `driver_locations` and
     * `vehicles.lat/lng` only keep the latest position, so this table is what
     * lets the admin heat map draw the routes vehicles actually travelled.
     */
    public function up(): void
    {
        Schema::create('vehicle_route_points', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('vehicle_id')->nullable()->constrained('vehicles')->nullOnDelete();
            $table->foreignId('driver_id')->nullable()->constrained('drivers')->nullOnDelete();
            $table->foreignId('emergency_report_id')->nullable()->constrained('emergency_reports')->nullOnDelete();
            $table->double('lat');
            $table->double('lng');
            $table->double('accuracy')->nullable();
            $table->unsignedSmallInteger('speed')->default(0);
            $table->unsignedSmallInteger('heading')->default(0);
            $table->timestampTz('recorded_at')->index();

            $table->index(['vehicle_id', 'recorded_at']);
            $table->index(['driver_id', 'recorded_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('vehicle_route_points');
    }
};
