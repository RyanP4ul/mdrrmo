<?php

use App\Models\VehicleRoutePoint;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Schedule::command('mobile:auto-dispatch')->everyMinute()->withoutOverlapping(5);
Schedule::command('mobile:send-schedule-reminders')->everyMinute()->withoutOverlapping(5);
Schedule::command('archives:purge')->dailyAt('02:00')->withoutOverlapping();
Schedule::command('model:prune', ['--model' => [VehicleRoutePoint::class]])->dailyAt('02:30')->withoutOverlapping();
