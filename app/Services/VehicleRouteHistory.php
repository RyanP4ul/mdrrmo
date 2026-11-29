<?php

namespace App\Services;

use App\Models\DriverResponderUser;
use App\Models\EmergencyReport;
use App\Models\Vehicle;
use App\Models\VehicleRoutePoint;
use Carbon\CarbonInterface;
use Illuminate\Support\Collection;

/**
 * Builds map-ready vehicle routes from the recorded GPS breadcrumbs.
 */
class VehicleRouteHistory
{
    /** Selectable route windows (query value => hours). */
    public const WINDOWS = ['24h' => 24, '7d' => 168];

    public const DEFAULT_WINDOW = '24h';

    /** A pause longer than this starts a new line instead of joining two trips. */
    public const SEGMENT_GAP_SECONDS = 600;

    /** Units that reported within this many seconds are shown as live. */
    public const LIVE_SECONDS = 300;

    /** Hard cap on breadcrumbs read per request (newest first). */
    public const MAX_POINTS = 20000;

    /** Polyline vertices sent to the browser per segment. */
    public const MAX_POINTS_PER_SEGMENT = 400;

    public static function normalizeWindow(mixed $value): string
    {
        return is_string($value) && isset(self::WINDOWS[$value]) ? $value : self::DEFAULT_WINDOW;
    }

    public static function since(string $window): CarbonInterface
    {
        return now()->subHours(self::WINDOWS[self::normalizeWindow($window)]);
    }

    /**
     * @return list<array<string, mixed>>
     */
    public function routes(CarbonInterface $since): array
    {
        $points = VehicleRoutePoint::query()
            ->where('recorded_at', '>=', $since)
            ->where(fn ($query) => $query->whereNotNull('vehicle_id')->orWhereNotNull('driver_id'))
            ->orderByDesc('recorded_at')
            ->orderByDesc('id')
            ->limit(self::MAX_POINTS)
            ->get(['id', 'vehicle_id', 'driver_id', 'emergency_report_id', 'lat', 'lng', 'speed', 'heading', 'recorded_at'])
            ->reverse()
            ->values();

        if ($points->isEmpty()) {
            return [];
        }

        $vehicles = Vehicle::withTrashed()
            ->with('team:id,team_name')
            ->whereIn('id', $points->pluck('vehicle_id')->filter()->unique())
            ->get()
            ->keyBy('id');
        $drivers = DriverResponderUser::withTrashed()
            ->with('activeMemberships.team:id,team_name')
            ->whereIn('id', $points->pluck('driver_id')->filter()->unique())
            ->get()
            ->keyBy('id');
        $reports = EmergencyReport::withTrashed()
            ->whereIn('id', $points->pluck('emergency_report_id')->filter()->unique())
            ->pluck('reference', 'id');

        return $points
            ->groupBy(fn (VehicleRoutePoint $point): string => $point->vehicle_id ? 'vehicle-'.$point->vehicle_id : 'driver-'.$point->driver_id)
            ->map(fn (Collection $group, string $key): array => $this->buildRoute($key, $group, $vehicles, $drivers, $reports))
            ->sortByDesc('lastSeenAt')
            ->values()
            ->all();
    }

    /**
     * @param  Collection<int, VehicleRoutePoint>  $group  chronological points of one unit
     */
    private function buildRoute(string $key, Collection $group, Collection $vehicles, Collection $drivers, Collection $reports): array
    {
        $segments = [];
        $current = [];
        $distance = 0.0;
        $previous = null;

        foreach ($group as $point) {
            if ($previous && $previous->recorded_at->diffInSeconds($point->recorded_at, true) > self::SEGMENT_GAP_SECONDS) {
                $segments[] = $current;
                $current = [];
            } elseif ($previous) {
                $distance += VehicleRoutePoint::distanceMeters($previous->lat, $previous->lng, $point->lat, $point->lng);
            }
            $current[] = [round($point->lat, 6), round($point->lng, 6)];
            $previous = $point;
        }
        $segments[] = $current;

        /** @var VehicleRoutePoint $first */
        $first = $group->first();
        /** @var VehicleRoutePoint $latest */
        $latest = $group->last();
        $vehicle = $latest->vehicle_id ? $vehicles->get($latest->vehicle_id) : null;
        $driver = $latest->driver_id ? $drivers->get($latest->driver_id) : null;
        $teamName = $vehicle?->team?->team_name ?? $driver?->activeMemberships->first()?->team?->team_name;
        $driverName = $driver ? trim((string) $driver->full_name) : null;

        return [
            'id' => $key,
            'vehicleId' => $vehicle?->getKey(),
            'label' => $vehicle?->displayName() ?? $teamName ?? $driverName ?? 'Response unit',
            'plate' => $vehicle?->plate_number,
            'vehicleType' => Vehicle::typeLabel($vehicle?->vehicle_type),
            'vehicleStatus' => $vehicle?->status,
            'teamName' => $teamName,
            'driverName' => $driverName ?: null,
            'reports' => $group->pluck('emergency_report_id')->filter()->unique()
                ->map(fn ($id) => $reports->get($id))->filter()->values()->take(-3)->values()->all(),
            'distanceKm' => round($distance / 1000, 2),
            'pointCount' => $group->count(),
            'startedAt' => $first->recorded_at->toIso8601String(),
            'lastSeenAt' => $latest->recorded_at->toIso8601String(),
            'isLive' => $latest->recorded_at->gte(now()->subSeconds(self::LIVE_SECONDS)),
            'latest' => [
                'lat' => round($latest->lat, 6),
                'lng' => round($latest->lng, 6),
                'speed' => $latest->speed,
                'heading' => $latest->heading,
            ],
            'segments' => array_map(fn (array $segment): array => $this->downsample($segment), $segments),
        ];
    }

    /**
     * @param  list<array{0: float, 1: float}>  $segment
     * @return list<array{0: float, 1: float}>
     */
    private function downsample(array $segment): array
    {
        $count = count($segment);
        if ($count <= self::MAX_POINTS_PER_SEGMENT) {
            return $segment;
        }

        $step = (int) ceil($count / (self::MAX_POINTS_PER_SEGMENT - 1));
        $sampled = [];
        for ($i = 0; $i < $count - 1; $i += $step) {
            $sampled[] = $segment[$i];
        }
        $sampled[] = $segment[$count - 1];

        return $sampled;
    }
}
