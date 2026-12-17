"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "../context/AuthContext";
import { initials } from "../lib/format";

interface NavItem {
  label: string;
  href: string;
  ready: boolean; // false = backend not built yet, shown as "Soon"
}

const NAV: NavItem[] = [
  { label: "Dashboard", href: "/dashboard", ready: true },
  { label: "Live Operations", href: "/live", ready: true },
  { label: "Campaigns", href: "/campaigns", ready: true },
  { label: "Events", href: "/events", ready: true },
  { label: "Campus Sourcing", href: "/campuses", ready: true },
  { label: "POC Directory", href: "/pocs", ready: true },
  { label: "Volunteers", href: "/volunteers", ready: true },
  { label: "Vendors", href: "/vendors", ready: true },
  { label: "Payments", href: "/payments", ready: true },
  { label: "Inventory", href: "/inventory", ready: false },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();

  const linkClass = (active: boolean) =>
    `flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition ${
      active
        ? "border-l-2 border-brand-bright bg-brand-bright/10 text-text"
        : "border-l-2 border-transparent text-muted hover:bg-raised hover:text-text"
    }`;

  return (
    <nav className="flex h-full flex-col gap-1 p-3">
      <div className="mb-6 flex items-center gap-2.5 px-2 pt-2">
        <Image src="/logo/HYPEDIN-logo.png" alt="HYPEDIN" width={110} height={32} className="h-7 w-auto object-contain" />
        <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-bold tracking-widest text-white">OPS</span>
      </div>

      {NAV.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        if (!item.ready) {
          return (
            <span key={item.href} className={`${linkClass(false)} cursor-not-allowed opacity-50 hover:bg-transparent`}>
              {item.label}
              <span className="text-[10px] uppercase tracking-wider">Soon</span>
            </span>
          );
        }
        return (
          <Link key={item.href} href={item.href} onClick={onNavigate} className={linkClass(active)}>
            {item.label}
          </Link>
        );
      })}

      <div className="mt-auto border-t border-line pt-3">
        <Link
          href="/settings"
          onClick={onNavigate}
          className={linkClass(pathname === "/settings")}
        >
          Settings
        </Link>
      </div>
    </nav>
  );
}

export default function OfficeShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    router.replace("/");
  };

  return (
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-line bg-panel lg:block">
        <Sidebar />
      </aside>

      {/* Mobile sidebar */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 bg-black/70 lg:hidden" onClick={() => setMenuOpen(false)}>
          <aside className="h-full w-64 border-r border-line bg-panel" onClick={(e) => e.stopPropagation()}>
            <Sidebar onNavigate={() => setMenuOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-line bg-ink/90 px-4 backdrop-blur sm:px-6">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            className="rounded-md border border-line px-2.5 py-1.5 text-sm text-muted lg:hidden"
            aria-label="Open menu"
          >
            ☰
          </button>
          <div className="hidden lg:block" />

          {user && (
            <div className="flex items-center gap-3">
              <div className="text-right">
                <p className="text-sm font-semibold text-text">{user.name}</p>
                <p className="text-xs text-muted">{user.role}</p>
              </div>
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand/20 text-sm font-bold text-brand-bright">
                {initials(user.name)}
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="ml-1 rounded-md border border-line px-3 py-1.5 text-xs font-semibold text-muted transition hover:border-brand hover:text-brand-bright"
              >
                Log out
              </button>
            </div>
          )}
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
