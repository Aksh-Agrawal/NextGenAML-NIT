import type { ReactNode } from "react";
import { Providers } from "@/components/Providers";
import { SessionGuard } from "@/components/SessionGuard";
import { Topbar } from "@/components/Topbar";
import { WorkspaceNav } from "@/components/WorkspaceNav";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <Providers>
      <SessionGuard role="bank_admin">
        <div className="workspace-shell">
          <header className="workspace-header">
            <WorkspaceNav />
            <Topbar />
          </header>
          <main className="workspace-main">{children}</main>
        </div>
      </SessionGuard>
    </Providers>
  );
}
