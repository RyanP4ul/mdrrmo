<?php

namespace Tests\Feature;

use App\Events\DriverLocationUpdated;
use App\Models\AdminUser;
use App\Models\DriverResponderUser;
use App\Models\ResponseTeam;
use App\Models\TeamMember;
use App\Models\Vehicle;
use App\Models\VehicleRoutePoint;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Event;
use Inertia\Testing\AssertableInertia as Assert;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AdminVehicleRouteMapTest extends TestCase
{
    use RefreshDatabase;

    /** @return array{0: DriverResponderUser, 1: Vehicle} */
    private function crewWithVehicle(): array
    {
        $driver = DriverResponderUser::factory()->create();
        $team = ResponseTeam::create(['team_name' => 'Alpha Team', 'status' => 'active', 'shift_team' => 'day']);
        TeamMember::create(['response_team_id' => $team->id, 'user_id' => $driver->id, 'name' => $driver->full_name, 'role' => 'Driver', 'status' => 'active']);
        $vehicle = Vehicle::create(['name' => 'Rescue One', 'response_team_id' => $team->id, 'vehicle_type' => 'ambulance', 'plate_number' => 'MED-1', 'status' => 'available']);
        $team->update(['active_vehicle_id' => $vehicle->id]);

        return [$driver, $vehicle];
    }

    private function openLocationSession(): string
    {
        return $this->postJson('/api/driver-responder/location/sessions', ['background' => true, 'notice_version' => 'driver-2026-11-04'])
            ->assertCreated()->json('session_id');
    }

    private function ping(string $session, int $sequence, float $lat, float $lng, float $accuracy = 8): void
    {
        $this->postJson('/api/driver-responder/location/sessions/'.$session.'/ping', [
            'sequence' => $sequence, 'lat' => $lat, 'lng' => $lng, 'accuracy' => $accuracy,
            'speed' => 10, 'heading' => 45, 'observed_at' => now()->toISOString(),
        ])->assertOk()->assertJsonPath('accepted', true);
    }

    public function test_driver_pings_build_a_vehicle_route_shown_with_incidents_on_the_admin_map(): void
    {
        Event::fake([DriverLocationUpdated::class]);
        [$driver, $vehicle] = $this->crewWithVehicle();
        Sanctum::actingAs($driver, ['session', 'driver-read', 'driver-write']);
        $session = $this->openLocationSession();

        $this->ping($session, 1, 14.8100, 120.9100);
        $this->travel(5)->seconds();
        $this->ping($session, 2, 14.81002, 120.91001); // ~2 m: thinned out
        $this->travel(5)->seconds();
        $this->ping($session, 3, 14.8200, 120.9100); // ~1.1 km north
        $this->travel(5)->seconds();
        $this->ping($session, 4, 14.8300, 120.9100, 150); // poor accuracy: live only, not a route point

        $this->assertDatabaseCount('vehicle_route_points', 2);
        $this->assertDatabaseHas('vehicle_route_points', ['vehicle_id' => $vehicle->id, 'driver_id' => $driver->id]);

        $this->actingAs(AdminUser::factory()->create())->get('/admin')->assertOk()->assertInertia(fn (Assert $page) => $page
            ->component('Admin/Dashboard')
            ->has('heatmap')
            ->where('routeWindow', '24h')
            ->has('vehicleRoutes', 1)
            ->where('vehicleRoutes.0.id', 'vehicle-'.$vehicle->id)
            ->where('vehicleRoutes.0.label', 'Rescue One')
            ->where('vehicleRoutes.0.plate', 'MED-1')
            ->where('vehicleRoutes.0.teamName', 'Alpha Team')
            ->where('vehicleRoutes.0.isLive', true)
            ->where('vehicleRoutes.0.pointCount', 2)
            ->where('vehicleRoutes.0.distanceKm', fn ($km) => $km > 1.0 && $km < 1.2)
            ->has('vehicleRoutes.0.segments', 1)
            ->has('vehicleRoutes.0.segments.0', 2)
            ->where('vehicleRoutes.0.latest.lat', 14.82));
    }

    public function test_route_window_and_long_pauses_shape_the_returned_routes(): void
    {
        [$driver, $vehicle] = $this->crewWithVehicle();
        $make = fn (float $lat, $at) => VehicleRoutePoint::create([
            'vehicle_id' => $vehicle->id, 'driver_id' => $driver->id, 'lat' => $lat, 'lng' => 120.91, 'recorded_at' => $at,
        ]);
        $make(14.70, now()->subDays(3));
        $make(14.80, now()->subHours(2));
        $make(14.81, now()->subHours(2)->addMinute());
        $make(14.82, now()->subHour()); // 59 min pause: new segment

        $admin = AdminUser::factory()->create();
        $this->actingAs($admin)->get('/admin')->assertInertia(fn (Assert $page) => $page
            ->where('vehicleRoutes.0.pointCount', 3)
            ->has('vehicleRoutes.0.segments', 2)
            ->where('vehicleRoutes.0.isLive', false));

        $this->actingAs($admin)->get('/admin?routes=7d')->assertInertia(fn (Assert $page) => $page
            ->where('routeWindow', '7d')
            ->where('vehicleRoutes.0.pointCount', 4));

        $this->actingAs($admin)->get('/admin?routes=bogus')->assertInertia(fn (Assert $page) => $page
            ->where('routeWindow', '24h'));
    }

    public function test_route_history_older_than_retention_is_pruned(): void
    {
        [$driver, $vehicle] = $this->crewWithVehicle();
        VehicleRoutePoint::create(['vehicle_id' => $vehicle->id, 'driver_id' => $driver->id, 'lat' => 14.8, 'lng' => 120.9, 'recorded_at' => now()->subDays(VehicleRoutePoint::RETENTION_DAYS + 1)]);
        VehicleRoutePoint::create(['vehicle_id' => $vehicle->id, 'driver_id' => $driver->id, 'lat' => 14.8, 'lng' => 120.9, 'recorded_at' => now()->subDay()]);

        $this->artisan('model:prune', ['--model' => [VehicleRoutePoint::class]])->assertSuccessful();

        $this->assertDatabaseCount('vehicle_route_points', 1);
    }
}
