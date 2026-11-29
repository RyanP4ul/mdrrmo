import { Head, Link, useForm, usePage } from '@inertiajs/react';
import { useRef, type FormEvent } from 'react';
import { route } from 'ziggy-js';
import { ArrowLeft, CheckCircle2, LoaderCircle, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ThemeToggle } from '@/components/ThemeToggle';

export default function AdminForgotPassword() {
    const { flash } = usePage<{ flash?: { status?: string | null } }>().props;
    const form = useForm({ email: '' });
    const emailInput = useRef<HTMLInputElement>(null);

    function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (form.processing) return;

        form.post(route('admin.password.email'), {
            preserveScroll: true,
            onError: () => emailInput.current?.focus(),
        });
    }

    return (
        <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10">
            <Head title="Admin password recovery" />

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

                <section aria-labelledby="forgot-heading" className="rounded-lg border bg-card p-6">
                    <h1 id="forgot-heading" className="text-lg font-semibold">Admin password recovery</h1>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                        Enter your administrator email address and we&apos;ll send a time-limited link to reset your password.
                    </p>

                    <form onSubmit={handleSubmit} className="mt-5 space-y-4" aria-busy={form.processing} noValidate>
                        {flash?.status && (
                            <div role="status" className="flex items-start gap-2 rounded-md border border-ok/30 bg-ok-soft p-3 text-sm text-ok">
                                <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                                <p>{flash.status}</p>
                            </div>
                        )}

                        {form.errors.email && (
                            <div role="alert" className="flex items-start gap-2 rounded-md border border-critical/30 bg-critical-soft p-3 text-sm text-critical">
                                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                                <p>{form.errors.email}</p>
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
                                autoComplete="email"
                                autoCapitalize="none"
                                spellCheck={false}
                                required
                                readOnly={form.processing}
                                autoFocus
                                value={form.data.email}
                                onChange={(event) => form.setData('email', event.target.value)}
                                aria-invalid={!!form.errors.email}
                            />
                        </div>

                        <Button type="submit" disabled={form.processing} className="w-full">
                            {form.processing ? (
                                <>
                                    <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                                    Sending reset link…
                                </>
                            ) : (
                                'Send password reset link'
                            )}
                        </Button>
                        <p role="status" className="sr-only">
                            {form.processing ? 'Sending reset link. Please wait.' : ''}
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

                <p className="mt-6 text-center text-xs text-muted-foreground">
                    Only active administrator accounts can recover credentials here.
                </p>
            </div>
        </main>
    );
}
