import RequireRole from "../components/RequireRole";
import FieldShell from "../components/FieldShell";
import { FIELD_ROLES } from "../lib/types";

// Field portal: POCs, Volunteers and Vendors only
export default function FieldLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireRole roles={FIELD_ROLES}>
      <FieldShell>{children}</FieldShell>
    </RequireRole>
  );
}
