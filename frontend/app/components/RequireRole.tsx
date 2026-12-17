"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "../context/AuthContext";
import { homeFor, type UserRole } from "../lib/types";
import Spinner from "./Spinner";

const spinner = (
  <div className="flex min-h-screen items-center justify-center">
    <Spinner />
  </div>
);

// Shows children only to logged-in users with one of the given roles
export default function RequireRole({ roles, children }: { roles: readonly UserRole[]; children: ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();

  const allowed = !!user && roles.includes(user.role);

  useEffect(() => {
    if (loading) return;
    if (!user) router.replace("/");
    else if (!roles.includes(user.role)) router.replace(homeFor(user.role));
  }, [loading, user, roles, router]);

  // Logged out or wrong portal: spinner while redirecting
  if (!loading && !allowed) return spinner;

  // While the login check runs, the page is already rendered but kept hidden behind the spinner.
  // Next.js needs the page in the tree to validate instant navigation, and the page's data can
  // start loading early. The backend still refuses data to anyone who isn't logged in.
  // The same structure is used in both states, so the page isn't rebuilt when the check finishes.
  return (
    <>
      {loading && spinner}
      <div hidden={loading}>{children}</div>
    </>
  );
}
