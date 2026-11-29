<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Models\AdminUser;
use App\Models\AuditLog;
use App\Notifications\AdminPasswordResetNotification;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\HttpFoundation\Response as HttpResponse;

class AdminPasswordResetController extends Controller
{
    private const GENERIC_SENT_MESSAGE = 'If an active administrator account matches that email, a password reset link has been sent.';

    public function create(): Response
    {
        return Inertia::render('Auth/AdminForgotPassword');
    }

    public function store(Request $request): RedirectResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email', 'max:255'],
        ]);

        $email = strtolower(trim($data['email']));
        $admin = AdminUser::query()
            ->where('email', $email)
            ->where('status', 'active')
            ->first();

        if ($admin) {
            try {
                Password::broker('admins')->sendResetLink(
                    ['email' => $admin->email],
                    function (AdminUser $user, string $token): void {
                        $user->notify(new AdminPasswordResetNotification($token));
                    },
                );

                AuditLog::create([
                    'user_id' => $admin->getKey(),
                    'user_type' => $admin->getMorphClass(),
                    'user_name' => $admin->full_name,
                    'action' => 'ADMIN_PASSWORD_RESET_REQUESTED',
                    'details' => "Administrator password reset link requested for {$admin->email}",
                    'local_id' => $request->ip(),
                ]);
            } catch (\Throwable $error) {
                report($error);
            }
        }

        return back()->with('status', self::GENERIC_SENT_MESSAGE);
    }

    public function edit(Request $request, string $token): HttpResponse
    {
        return Inertia::render('Auth/AdminResetPassword', [
            'token' => $token,
            'email' => (string) $request->query('email', ''),
        ])->toResponse($request)->withHeaders([
            'Cache-Control' => 'no-store, no-cache, must-revalidate, max-age=0',
            'Referrer-Policy' => 'no-referrer',
        ]);
    }

    public function update(Request $request): RedirectResponse
    {
        $data = $request->validate([
            'token' => ['required', 'string', 'max:255'],
            'email' => ['required', 'email', 'max:255'],
            'password' => ['required', 'string', 'min:8', 'max:128', 'confirmed'],
        ]);

        $email = strtolower(trim($data['email']));
        $admin = AdminUser::query()
            ->where('email', $email)
            ->where('status', 'active')
            ->first();

        if (! $admin) {
            throw ValidationException::withMessages([
                'token' => 'This password reset link is invalid or has expired.',
            ]);
        }

        $credentials = [
            'email' => $admin->email,
            'token' => $data['token'],
            'password' => $data['password'],
            'password_confirmation' => $request->input('password_confirmation'),
        ];

        $status = DB::transaction(function () use ($admin, $credentials, $request): string {
            $locked = AdminUser::query()
                ->whereKey($admin->getKey())
                ->where('status', 'active')
                ->lockForUpdate()
                ->first();

            if (! $locked) {
                return Password::INVALID_USER;
            }

            return Password::broker('admins')->reset(
                $credentials,
                function (AdminUser $user, string $password) use ($request): void {
                    $user->forceFill([
                        'password' => $password,
                        'remember_token' => Str::random(60),
                    ])->save();

                    // Invalidate all existing web sessions and API tokens for this admin.
                    DB::table('sessions')
                        ->where('user_id', $user->getAuthIdentifier())
                        ->delete();
                    $user->tokens()->delete();

                    AuditLog::create([
                        'user_id' => $user->getKey(),
                        'user_type' => $user->getMorphClass(),
                        'user_name' => $user->full_name,
                        'action' => 'ADMIN_PASSWORD_RESET_COMPLETED',
                        'details' => "Administrator password reset completed for {$user->email}",
                        'local_id' => $request->ip(),
                    ]);
                },
            );
        });

        if ($status !== Password::PASSWORD_RESET) {
            throw ValidationException::withMessages([
                'token' => 'This password reset link is invalid or has expired.',
            ]);
        }

        return redirect()
            ->route('login')
            ->with('status', 'Your administrator password has been reset. You can now sign in with your new password.');
    }
}
