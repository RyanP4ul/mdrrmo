import { Head, Link, useForm } from '@inertiajs/react';
import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { route } from 'ziggy-js';
import { ArrowLeft, Eye, EyeOff, LoaderCircle, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ThemeToggle } from '@/components/ThemeToggle';

interface Props {
    token: string;
    email: string;
}

export default function AdminResetPassword({ token, email }: Props) {
    const form = useForm({
        token,
        email,
        password: '',
        password_confirmation: '',
    });

    const [showPassword, setShowPassword] = useState(false);
    const [showConfirm, setShowConfirm] = useState(false);
    const [capsLock, setCapsLock] = useState(false);
    const passwordInput = useRef<HTMLInputElement>(null);
    const emailInput = useRef<HTMLInputElement>(null);

    const checkCapsLock = (event: KeyboardEvent<HTMLInputElement>) => {
        setCapsLock(event.getModifierState('CapsLock'));
    };

    function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (form.processing) return;

        form.post(route('admin.password.update'), {
            preserveScroll: true,
            onError: (errors) => {
                if (errors.email) emailInput.current?.focus();
                else passwordInput.current?.focus();
            },
            onFinish: () => form.reset('password', 'password_confirmation'),
        });
    }

    const tokenError = form.errors.token;

    return (
        <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10">
            <Head title="Reset administrator password" />

            <div className="w-full max-w-sm">
                <div className="mb-6 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <img src="/mdrrmo-logo.webp" alt="" width={44} height={44} className="size-11 object-contain" />
                        <div className="leading-tight">
                            <p className="text-base font-semibold tracking-wide">MDRRMO</p>
                            <p className="text-xs text-muted-foreground">Municipal Disaster Risk Reduction and Management Office</p>
                        </div>
                    </div>
                    <ThemeToggle className="shrink-0" />
                </div>

                <section aria-labelledby="reset-heading" className="rounded-lg border bg-card p-6">
                    <h1 id="reset-heading" className="text-lg font-semibold">Set a new password</h1>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                        Choose a strong password (at least 8 characters). Existing admin sessions will be signed out.
                    </p>

                    <form onSubmit={handleSubmit} className="mt-5 space-y-4" aria-busy={form.processing} noValidate>
                        {tokenError && (
                            <div role="alert" className="space-y-1.5 rounded-md border border-critical/30 bg-critical-soft p-3 text-sm text-critical">
                                <div className="flex items-start gap-2">
                                    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                                    <p>{tokenError}</p>
                                </div>
                                <Link
                                    href={route('admin.password.request')}
                                    className="inline-block text-xs font-medium underline underline-offset-4"
                                >
                                    Request a new reset link
                                </Link>
                            </div>
                        )}

                        <div className="space-y-1.5">
                            <Label htmlFor="email">Administrator email</Label>
                            <Input
                                ref={emailInput}
                                id="email"
                                name="email"
                                type="email"
                                inputMode="email"
                                autoComplete="username"
                                autoCapitalize="none"
                                spellCheck={false}
                                required
                                readOnly={form.processing || Boolean(email)}
                                value={form.data.email}
                                onChange={(event) => form.setData('email', event.target.value)}
                                aria-invalid={!!form.errors.email}
                                aria-describedby={form.errors.email ? 'email-error' : undefined}
                                className={email ? 'bg-muted/60 text-muted-foreground' : undefined}
                            />
                            {form.errors.email && <p id="email-error" className="text-xs text-critical">{form.errors.email}</p>}
                        </div>

                        <div className="space-y-1.5">
                            <Label htmlFor="password">New password</Label>
                            <div className="relative">
                                <Input
                                    ref={passwordInput}
                                    id="password"
                                    name="password"
                                    type={showPassword ? 'text' : 'password'}
                                    autoComplete="new-password"
                                    required
                                    autoFocus
                                    readOnly={form.processing}
                                    value={form.data.password}
                                    onChange={(event) => form.setData('password', event.target.value)}
                                    onKeyDown={checkCapsLock}
                                    onKeyUp={checkCapsLock}
                                    onBlur={() => setCapsLock(false)}
                                    aria-invalid={!!form.errors.password}
                                    aria-describedby={
                                        [form.errors.password && 'password-error', capsLock && 'caps-lock-hint']
                                            .filter(Boolean)
                                            .join(' ') || undefined
                                    }
                                    className="pr-11"
                                />
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="absolute right-0.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                                    onClick={() => setShowPassword((shown) => !shown)}
                                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                                    aria-pressed={showPassword}
                                    aria-controls="password"
                                >
                                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                                </Button>
                            </div>
                            {form.errors.password && <p id="password-error" className="text-xs text-critical">{form.errors.password}</p>}
                            {capsLock && <p id="caps-lock-hint" role="status" className="text-xs text-warning">Caps Lock is on.</p>}
                        </div>

                        <div className="space-y-1.5">
                            <Label htmlFor="password_confirmation">Confirm new password</Label>
                            <div className="relative">
                                <Input
                                    id="password_confirmation"
                                    name="password_confirmation"
                                    type={showConfirm ? 'text' : 'password'}
                                    autoComplete="new-password"
                                    required
                                    readOnly={form.processing}
                                    value={form.data.password_confirmation}
                                    onChange={(event) => form.setData('password_confirmation', event.target.value)}
                                    onKeyDown={checkCapsLock}
                                    onKeyUp={checkCapsLock}
                                    onBlur={() => setCapsLock(false)}
                                    aria-invalid={!!form.errors.password_confirmation}
                                    className="pr-11"
                                />
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="absolute right-0.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                                    onClick={() => setShowConfirm((shown) => !shown)}
                                    aria-label={showConfirm ? 'Hide confirmation password' : 'Show confirmation password'}
                                    aria-pressed={showConfirm}
                                    aria-controls="password_confirmation"
                                >
                                    {showConfirm ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                                </Button>
                            </div>
                        </div>

                        <Button type="submit" disabled={form.processing} className="w-full">
                            {form.processing ? (
                                <>
                                    <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                                    Resetting password…
                                </>
                            ) : (
                                'Reset password'
                            )}
                        </Button>
                        <p role="status" className="sr-only">
                            {form.processing ? 'Resetting password. Please wait.' : ''}
                        </p>
                    </form>

                    <div className="mt-4 border-t pt-4">
                        <Link
                            href={route('login')}
                            className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
                        >
                            <ArrowLeft className="size-4" aria-hidden="true" />
                            Back to sign in
                        </Link>
                    </div>
                </section>
            </div>
        </main>
    );
}
