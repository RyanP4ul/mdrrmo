<?php

namespace App\Services;

use App\Models\DriverResponderUser;
use App\Models\Vehicle;
use App\Models\VehicleRoutePoint;
use Carbon\CarbonInterface;

/**
 * Appends accepted GPS fixes to the vehicle route history used by the admin
 * heat map. Recording is thinned so a parked unit does not flood the table.
 */
class VehicleRouteRecorder
{
    /** Fixes less precise than this would draw zig-zags rather than a route. */
    public const MAX_ACCURACY_METERS = 100;

    /** Minimum movement before a new breadcrumb is stored. */
    public const MIN_DISTANCE_METERS = 10;

    /** A stationary unit still gets one breadcrumb per interval. */
    public const HEARTBEAT_SECONDS = 120;

    /** Record a fix sent by a driver/responder, resolving the vehicle they operate. */
    public function recordForDriver(
        DriverResponderUser|int $driver,
        float $lat,
        float $lng,
        ?float $accuracy,
        int $speedKmh,
        int $heading,
        CarbonInterface $observedAt,
    ): ?VehicleRoutePoint {
        $driver = $driver instanceof DriverResponderUser ? $driver : DriverResponderUser::find($driver);
        if (! $driver) {
            return null;
        }

        [$vehicleId, $reportId] = $this->resolveVehicle($driver);

        return $this->record($vehicleId, $driver->getKey(), $reportId, $lat, $lng, $accuracy, $speedKmh, $heading, $observedAt);
    }

    /** Record a fix sent through the per-vehicle tracking session API. */
    public function recordForVehicle(
        Vehicle $vehicle,
        ?int $driverId,
        ?int $reportId,
        float $lat,
        float $lng,
        ?float $accuracy,
        int $speedKmh,
        int $heading,
        CarbonInterface $observedAt,
    ): ?VehicleRoutePoint {
        return $this->record($vehicle->getKey(), $driverId, $reportId, $lat, $lng, $accuracy, $speedKmh, $heading, $observedAt);
    }

    /**
     * @return array{0: int|null, 1: int|null} [vehicle id, emergency report id]
     */
    private function resolveVehicle(DriverResponderUser $driver): array
    {
        $driver->loadMissing('activeAssignments', 'activeMemberships.team');

        $report = $driver->activeAssignments->first();
        if ($report) {
            return [$report->resolvedVehicle()?->getKey(), $report->getKey()];
        }

        $team = $driver->activeMemberships->first()?->team;

        return [$team?->resolveActiveVehicle()?->getKey(), null];
    }

    private function record(
        ?int $vehicleId,
        ?int $driverId,
        ?int $reportId,
        float $lat,
        float $lng,
        ?float $accuracy,
        int $speedKmh,
        int $heading,
        CarbonInterface $observedAt,
    ): ?VehicleRoutePoint {
        if ($accuracy !== null && $accuracy > self::MAX_ACCURACY_METERS) {
            return null;
        }

        $previous = VehicleRoutePoint::query()
            ->when(
                $vehicleId !== null,
                fn ($query) => $query->where('vehicle_id', $vehicleId),
                fn ($query) => $query->whereNull('vehicle_id')->where('driver_id', $driverId),
            )
            ->latest('recorded_at')
            ->first();

        if ($previous) {
            if ($observedAt->lte($previous->recorded_at)) {
                return null;
            }

            $moved = VehicleRoutePoint::distanceMeters($previous->lat, $previous->lng, $lat, $lng);
            $elapsed = $previous->recorded_at->diffInSeconds($observedAt, true);
            $sameContext = $previous->driver_id === $driverId && $previous->emergency_report_id === $reportId;

            if ($sameContext && $moved < self::MIN_DISTANCE_METERS && $elapsed < self::HEARTBEAT_SECONDS) {
                return null;
            }
        }

        return VehicleRoutePoint::create([
            'vehicle_id' => $vehicleId,
            'driver_id' => $driverId,
            'emergency_report_id' => $reportId,
            'lat' => $lat,
            'lng' => $lng,
            'accuracy' => $accuracy,
            'speed' => max(0, min(65535, $speedKmh)),
            'heading' => max(0, min(360, $heading)),
            'recorded_at' => $observedAt->copy()->utc(),
        ]);
    }
}
