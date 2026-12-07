"use client";

import { Button, Input, Label, TextField } from "@heroui/react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { PasswordInput } from "@sunpride/ui";
import { LoadingScreen } from "./auth-gate";
import { SsoButtons } from "./integrity/sso";
import { safeAuthDestination } from "../lib/auth/routing";
import { useSession } from "../lib/auth/session";
import { processStep, useFormTelemetry } from "../lib/telemetry";

type AuthMode = "login" | "register";

export function AuthScreen({
  mode,
  next,
  notice,
}: {
  mode: AuthMode;
  next?: string;
  /** A plain note above the form (e.g. after a password reset). */
  notice?: string;
}) {
  const session = useSession();
  const isLoading = session.status === "loading";
  // A refused profile is still signed in: the dashboard gate explains it.
  const isAuthenticated =
    session.status === "authenticated" || session.status === "refused";
  const router = useRouter();
  const [error, setError] = useState<{
    message: string;
    credentialsRejected: boolean;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const formTelemetry = useFormTelemetry(
    mode === "login" ? "sign_in" : "register",
    {
      required:
        mode === "login"
          ? ["email", "password"]
          : ["name", "email", "password"],
    },
  );
  const destination =
    session.profile?.role === "distributor"
      ? "/distributor"
      : safeAuthDestination(next);

  useEffect(() => {
    if (isAuthenticated) router.replace(destination);
  }, [destination, isAuthenticated, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email") ?? "")
      .trim()
      .toLowerCase();
    const password = String(data.get("password") ?? "");
    const name = String(data.get("name") ?? "Sunpride User").trim();

    const isSignIn = mode === "login";
    if (isSignIn) processStep("sign_in", "password", "started");
    try {
      const result =
        mode === "login"
          ? await session.signIn({ email, password })
          : await session.signUp({ email, password, name });

      if (result.error) {
        formTelemetry.submitted("server_rejected");
        if (isSignIn)
          processStep("sign_in", "password", "failed", {
            error_code: result.error.code,
          });
        const credentialsRejected =
          isSignIn &&
          result.error.status === 401 &&
          result.error.code === "invalid_credentials";
        setError({
          message: credentialsRejected
            ? "Email or password is incorrect. Check your email and use Show password to check what you typed."
            : (result.error.message ?? "Sign in failed. Try again."),
          credentialsRejected,
        });
        return;
      }

      formTelemetry.submitted("success");
      if (isSignIn) processStep("sign_in", "password", "completed");
      router.replace(destination);
      router.refresh();
    } catch {
      formTelemetry.submitted("error");
      if (isSignIn)
        processStep("sign_in", "password", "failed", { error_code: "error" });
      setError({
        message:
          mode === "login"
            ? "Sign in could not be completed. Try again."
            : "Account unavailable. Check your invitation.",
        credentialsRejected: false,
      });
    } finally {
      setPending(false);
    }
  }

  function passwordKey(event: KeyboardEvent<HTMLInputElement>) {
    setCapsLock(event.getModifierState("CapsLock"));
  }

  if (isLoading || isAuthenticated) return <LoadingScreen label="Loading…" />;

  const isLogin = mode === "login";
  const alternateHref = isLogin
    ? `/register?next=${encodeURIComponent(destination)}`
    : `/login?next=${encodeURIComponent(destination)}`;

  return (
    <main className="grid min-h-screen place-items-center bg-background p-5">
      <section className="w-full max-w-[400px] rounded-2xl border border-border bg-surface p-6 sm:p-8">
        <Image
          src="/sunpride-logo.jpg"
          alt="Sunpride"
          width={56}
          height={56}
          priority
          className="mb-6 rounded-[7px]"
        />
        <h1 className="text-[26px] font-semibold tracking-tight text-foreground">
          {isLogin ? "Sign in" : "Create account"}
        </h1>
        <p className="mt-2 text-[13px] leading-5 text-muted">
          {isLogin
            ? "First time here? Choose Create account and use the email address your invitation was sent to."
            : "Use the email address your invitation was sent to, and choose a password of at least 8 characters."}
        </p>
        {notice ? (
          <p
            role="status"
            className="mt-4 rounded-md bg-success-soft px-3 py-2 text-sm font-medium text-success-soft-foreground"
          >
            {notice}
          </p>
        ) : null}
        <form
          {...formTelemetry.bind}
          onSubmit={submit}
          className="mt-6 grid gap-4"
        >
          {!isLogin ? (
            <TextField className="grid gap-1.5">
              <Label className="text-[13px] font-medium">Full name</Label>
              <Input
                name="name"
                autoComplete="name"
                required
                className="h-10 rounded-[10px] border border-border bg-surface"
              />
            </TextField>
          ) : null}
          <TextField className="grid gap-1.5">
            <Label className="text-[13px] font-medium">Email</Label>
            <Input
              name="email"
              type="email"
              autoComplete="email"
              required
              className="h-10 rounded-[10px] border border-border bg-surface"
            />
          </TextField>
          <div className="grid gap-1.5">
            <label htmlFor="password" className="text-[13px] font-medium">
              Password
            </label>
            <PasswordInput
              id="password"
              name="password"
              minLength={8}
              autoComplete={isLogin ? "current-password" : "new-password"}
              onKeyDown={passwordKey}
              onKeyUp={passwordKey}
              onBlur={() => setCapsLock(false)}
              aria-describedby={capsLock ? "password-caps-lock" : undefined}
              required
            />
            {capsLock ? (
              <p
                id="password-caps-lock"
                role="status"
                className="text-[13px] text-muted"
              >
                Caps Lock is on. Passwords are case-sensitive.
              </p>
            ) : null}
            {isLogin ? (
              <Link
                href="/forgot-password"
                className="justify-self-end text-[13px] font-medium text-muted hover:text-foreground"
              >
                Forgot password?
              </Link>
            ) : null}
          </div>
          {error ? (
            <div
              role="alert"
              className="grid gap-2 rounded-md bg-danger-soft px-3 py-2 text-sm font-medium text-danger-soft-foreground"
            >
              <p>{error.message}</p>
              {error.credentialsRejected ? (
                <p>
                  Forgot your password?{" "}
                  <Link
                    href="/forgot-password"
                    className="underline underline-offset-2"
                  >
                    Reset password
                  </Link>
                  {" instead of guessing again."}
                </p>
              ) : null}
            </div>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            isPending={pending}
            className="mt-2 w-full"
          >
            {isLogin ? "Sign in" : "Create account"}
          </Button>
        </form>
        {isLogin ? <SsoButtons /> : null}
        <Link
          href={alternateHref}
          className="mt-5 block w-full text-center text-sm font-medium text-muted hover:text-foreground"
        >
          {isLogin ? "Create account" : "Sign in"}
        </Link>
        <Link
          href="/help"
          className="mt-3 block w-full text-center text-[13px] text-muted hover:text-foreground"
        >
          Help for testers
        </Link>
        <Link
          href="/privacy"
          className="mt-2 block w-full text-center text-[13px] text-muted hover:text-foreground"
        >
          Privacy policy
        </Link>
      </section>
    </main>
  );
}
