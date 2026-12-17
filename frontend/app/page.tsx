"use client";

import { useEffect, useState, type FormEvent } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { api, getErrorMessage } from "./lib/api";
import { homeFor, type Portal, type User } from "./lib/types";
import { useAuth } from "./context/AuthContext";
import Spinner from "./components/Spinner";
import { errorBox, inputClass, labelClass, primaryButton, successBox } from "./components/ui";

type Method = "password" | "otp";

export default function LoginPage() {
  const router = useRouter();
  const { user, loading: authLoading, setUser } = useAuth();

  const [portal, setPortal] = useState<Portal>("office");
  const [method, setMethod] = useState<Method>("password");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  // Already logged in: go straight to the right portal
  useEffect(() => {
    if (!authLoading && user) router.replace(homeFor(user.role));
  }, [authLoading, user, router]);

  const switchMethod = (next: Method) => {
    setMethod(next);
    setError("");
    setInfo("");
    setOtpSent(false);
    setOtp("");
  };

  const finishLogin = (loggedIn: User) => {
    setUser(loggedIn);
    router.replace(homeFor(loggedIn.role));
  };

  const sendOtp = async () => {
    setError("");
    setInfo("");
    if (!identifier.trim() || identifier.includes("@")) {
      setError("Enter your phone number to get an OTP.");
      return;
    }
    setBusy(true);
    try {
      const res = await api.post<{ message: string }>("/auth/otp/send", { phoneNumber: identifier });
      setOtpSent(true);
      setInfo(res.data.message);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");

    if (method === "otp" && !otpSent) {
      await sendOtp();
      return;
    }

    if (!identifier.trim() || (method === "password" ? !password : !otp.trim())) {
      setError(method === "password" ? "Enter your email or phone and password." : "Enter the 6-digit OTP.");
      return;
    }

    setBusy(true);
    try {
      const res =
        method === "password"
          ? await api.post<{ user: User }>("/auth/login", { identifier, password, portal, rememberMe })
          : await api.post<{ user: User }>("/auth/otp/verify", { phoneNumber: identifier, otp, portal, rememberMe });
      finishLogin(res.data.user);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (authLoading || user) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const toggle = (active: boolean) =>
    `flex-1 rounded-md px-3 py-2 text-sm font-semibold transition ${
      active ? "bg-brand text-white shadow" : "text-muted hover:text-text"
    }`;

  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      {/* Left: brand panel (desktop only) */}
      <section className="relative hidden flex-col justify-between overflow-hidden border-r border-line bg-[radial-gradient(circle_at_20%_20%,#410001_0%,#0a0a0a_60%)] p-12 lg:flex">
        <div className="flex items-center gap-3">
          <Image src="/logo/HYPEDIN-logo.png" alt="HYPEDIN" width={140} height={40} className="h-9 w-auto" preload />
          <span className="text-xs font-semibold tracking-widest text-muted">INTERNAL OPS</span>
        </div>
        <div>
          <h1 className="max-w-md text-4xl font-bold leading-tight">
            Pan-India Campus <span className="text-brand-bright">Activation</span> Engine
          </h1>
          <p className="mt-4 max-w-md text-muted">
            Run college tours, ground crew rosters, geo-tagged proofs and UPI settlements from one place.
          </p>
        </div>
        <p className="text-xs tracking-widest text-zinc-600">SECURE • ROLE-BASED ACCESS</p>
      </section>

      {/* Right: sign-in form */}
      <section className="flex items-center justify-center p-6">
        <div className="w-full max-w-md">
          <div className="mb-8 flex justify-center lg:hidden">
            <Image src="/logo/HYPEDIN-logo.png" alt="HYPEDIN" width={140} height={40} className="h-10 w-auto" />
          </div>

          <h2 className="text-2xl font-bold">Operator Sign In</h2>
          <p className="mt-1 text-sm text-muted">Select your portal to continue</p>

          <div className="mt-6 flex gap-1 rounded-lg border border-line bg-panel p-1">
            <button type="button" className={toggle(portal === "office")} onClick={() => setPortal("office")}>
              Office: Admin / Manager
            </button>
            <button type="button" className={toggle(portal === "field")} onClick={() => setPortal("field")}>
              Field: POC / Crew
            </button>
          </div>

          <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-5">
            <div>
              <label htmlFor="identifier" className={labelClass}>
                {method === "password" ? "Work Email or Phone" : "Phone Number"}
              </label>
              <input
                id="identifier"
                type="text"
                autoComplete="username"
                placeholder={method === "password" ? "you@hypedin.co or +91 98201 44120" : "+91 98201 44120"}
                value={identifier}
                disabled={otpSent}
                onChange={(e) => setIdentifier(e.target.value)}
                className={inputClass}
              />
            </div>

            {method === "password" ? (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="password" className={`${labelClass} mb-0`}>
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMethod("otp")}
                    className="text-xs font-semibold text-brand-bright hover:underline"
                  >
                    Use 6-digit OTP
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="Enter password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`${inputClass} pr-16`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted hover:text-brand-bright"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="otp" className={`${labelClass} mb-0`}>
                    OTP
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMethod("password")}
                    className="text-xs font-semibold text-brand-bright hover:underline"
                  >
                    Use password instead
                  </button>
                </div>
                {otpSent ? (
                  <>
                    <input
                      id="otp"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      placeholder="Enter 6-digit OTP"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                      className={`${inputClass} tabular tracking-[0.4em]`}
                    />
                    <button
                      type="button"
                      onClick={() => switchMethod("otp")}
                      className="mt-2 text-xs text-muted hover:text-text"
                    >
                      Change number or resend
                    </button>
                  </>
                ) : (
                  <p className="text-sm text-muted">We&apos;ll text a 6-digit code to this number.</p>
                )}
              </div>
            )}

            <label className="flex items-center gap-2 text-sm text-muted">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-4 w-4 accent-brand"
              />
              Keep session active (12h)
            </label>

            {error && <p className={errorBox}>{error}</p>}
            {info && !error && <p className={successBox}>{info}</p>}

            <button type="submit" disabled={busy} className={`${primaryButton} w-full py-3`}>
              {busy
                ? "Please wait..."
                : method === "otp" && !otpSent
                  ? "Send OTP"
                  : portal === "office"
                    ? "Sign In to Command Dashboard"
                    : "Sign In to Field Portal"}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-zinc-600">Need access? Ask your HYPEDIN admin.</p>
        </div>
      </section>
    </main>
  );
}
