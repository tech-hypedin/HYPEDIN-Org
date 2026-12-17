"use client";

import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "../context/AuthContext";
import { initials } from "../lib/format";

// Phone-first frame for the field portal: slim top bar, one narrow column
export default function FieldShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const router = useRouter();

  const handleLogout = async () => {
    await logout();
    router.replace("/");
  };

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line bg-ink/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-lg items-center justify-between px-4">
          <Link href="/field" className="flex items-center gap-2">
            <Image src="/logo/HYPEDIN-logo.png" alt="HYPEDIN" width={100} height={28} className="h-5 w-auto" />
            <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-bold tracking-widest text-white">FIELD</span>
          </Link>
          {user && (
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand/20 text-xs font-bold text-brand-bright" title={user.name}>
                {initials(user.name)}
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-md border border-line px-2.5 py-1.5 text-xs font-semibold text-muted transition hover:border-brand hover:text-brand-bright"
              >
                Log out
              </button>
            </div>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-lg px-4 pb-16 pt-5">{children}</main>
    </div>
  );
}
