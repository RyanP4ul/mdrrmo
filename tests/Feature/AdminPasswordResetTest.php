<?php

namespace Tests\Feature;

use App\Models\AdminUser;
use App\Models\DispatcherUser;
use App\Models\DriverResponderUser;
use App\Models\ResidentUser;
use App\Notifications\AdminPasswordResetNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

class AdminPasswordResetTest extends TestCase
{
    use RefreshDatabase;

    public function test_forgot_password_page_renders_for_guests(): void
    {
        $this->get(route('admin.password.request'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page->component('Auth/AdminForgotPassword'));
    }

    public function test_active_admin_can_request_link_and_reset_password(): void
    {
        Notification::fake();

        $admin = AdminUser::factory()->create([
            'email' => 'admin@mdrrmo.gov.ph',
            'status' => 'active',
        ]);

        // Seed an existing web session and Sanctum token to verify revocation on reset.
        DB::table('sessions')->insert([
            'id' => 'old-admin-session',
            'user_id' => $admin->getAuthIdentifier(),
            'ip_address' => '127.0.0.1',
            'user_agent' => 'PHPUnit',
            'payload' => 'test',
            'last_activity' => time(),
        ]);
        $admin->createToken('existing-device');

        $this->post(route('admin.password.email'), ['email' => 'ADMIN@mdrrmo.gov.ph'])
            ->assertRedirect()
            ->assertSessionHas('status');

        $token = null;
        Notification::assertSentTo($admin, AdminPasswordResetNotification::class, function ($notification) use (&$token): bool {
            $token = $notification->token;

            return is_string($token) && $token !== '';
        });

        $this->assertDatabaseHas('audit_logs', [
            'user_id' => $admin->id,
            'action' => 'ADMIN_PASSWORD_RESET_REQUESTED',
        ]);

        // Reset form renders with strict cache/referrer headers.
        $this->get(route('admin.password.reset', ['token' => $token, 'email' => $admin->email]))
            ->assertOk()
            ->assertHeader('Referrer-Policy', 'no-referrer')
            ->assertInertia(fn (Assert $page) => $page
                ->component('Auth/AdminResetPassword')
                ->where('token', $token)
                ->where('email', $admin->email));

        $this->post(route('admin.password.update'), [
            'token' => $token,
            'email' => $admin->email,
            'password' => 'NewSecurePass123!',
            'password_confirmation' => 'NewSecurePass123!',
        ])
            ->assertRedirect(route('login'))
            ->assertSessionHas('status');

        $admin->refresh();
        $this->assertTrue(Hash::check('NewSecurePass123!', $admin->password));
        $this->assertDatabaseMissing('sessions', ['id' => 'old-admin-session']);
        $this->assertSame(0, $admin->tokens()->count());
        $this->assertDatabaseHas('audit_logs', [
            'user_id' => $admin->id,
            'action' => 'ADMIN_PASSWORD_RESET_COMPLETED',
        ]);

        // Admin can sign in with the new password.
        $this->post(route('api.auth.login'), [
            'email' => $admin->email,
            'password' => 'NewSecurePass123!',
        ])->assertRedirect(route('dashboard'));
    }

    public function test_non_admin_inactive_archived_and_unknown_emails_never_receive_reset_links(): void
    {
        Notification::fake();

        $dispatcher = DispatcherUser::factory()->create(['email' => 'dispatcher@mdrrmo.gov.ph', 'status' => 'active']);
        $driver = DriverResponderUser::factory()->create(['email' => 'driver@mdrrmo.gov.ph', 'status' => 'active']);
        $resident = ResidentUser::factory()->create(['email' => 'resident@mdrrmo.gov.ph', 'status' => 'active']);
        $inactiveAdmin = AdminUser::factory()->create(['email' => 'inactive@mdrrmo.gov.ph', 'status' => 'inactive']);
        $archivedAdmin = AdminUser::factory()->create(['email' => 'archived@mdrrmo.gov.ph', 'status' => 'active']);
        $archivedAdmin->delete();

        $emails = [
            $dispatcher->email,
            $driver->email,
            $resident->email,
            $inactiveAdmin->email,
            $archivedAdmin->email,
            'nobody@mdrrmo.gov.ph',
        ];

        foreach ($emails as $email) {
            $this->post(route('admin.password.email'), ['email' => $email])
                ->assertRedirect()
                ->assertSessionHas('status');
        }

        Notification::assertNothingSent();
        $this->assertDatabaseCount('admin_password_reset_tokens', 0);
    }

    public function test_expired_or_invalid_tokens_are_rejected(): void
    {
        $admin = AdminUser::factory()->create(['email' => 'admin@mdrrmo.gov.ph', 'status' => 'active']);
        $token = Password::broker('admins')->createToken($admin);

        // Wrong token
        $this->post(route('admin.password.update'), [
            'token' => 'wrong-token',
            'email' => $admin->email,
            'password' => 'NewSecurePass123!',
            'password_confirmation' => 'NewSecurePass123!',
        ])->assertSessionHasErrors('token');

        // Expired token (> 30 minutes)
        $this->travel(31)->minutes();
        $this->post(route('admin.password.update'), [
            'token' => $token,
            'email' => $admin->email,
            'password' => 'NewSecurePass123!',
            'password_confirmation' => 'NewSecurePass123!',
        ])->assertSessionHasErrors('token');
    }

    public function test_forgot_password_requests_are_rate_limited(): void
    {
        Notification::fake();

        for ($i = 0; $i < 3; $i++) {
            $this->post(route('admin.password.email'), ['email' => 'someone@mdrrmo.gov.ph'])
                ->assertRedirect();
        }

        $this->post(route('admin.password.email'), ['email' => 'someone@mdrrmo.gov.ph'])
            ->assertStatus(429);
    }
}
