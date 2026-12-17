import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthProvider } from "./context/AuthContext";
import "./globals.css";

export const metadata: Metadata = {
  title: "HYPEDIN Ops",
  description: "Pan-India campus activation command centre",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        {/* Pages read the URL (useParams / useSearchParams) in the browser, so they need a Suspense boundary for production builds */}
        <Suspense fallback={null}>
          <AuthProvider>{children}</AuthProvider>
        </Suspense>
      </body>
    </html>
  );
}