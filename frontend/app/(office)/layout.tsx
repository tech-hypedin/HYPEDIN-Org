import RequireRole from "../components/RequireRole";
import OfficeShell from "../components/OfficeShell";
import { OFFICE_ROLES } from "../lib/types";

// Office pages wait for the login check, so skip Next.js's instant-navigation check
export const instant = false;

// Every page inside (office) is for Admins and Managers only
export default function OfficeLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireRole roles={OFFICE_ROLES}>
      <OfficeShell>{children}</OfficeShell>
    </RequireRole>
  );
}