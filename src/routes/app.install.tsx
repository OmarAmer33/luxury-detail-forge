import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { InstallGuide } from "@/components/owner/InstallGuide";
import {
  IOS_WALKTHROUGH_SEEN_KEY,
  installKind,
  readDevice,
  type InstallKind,
} from "@/lib/owner/standalone";

export const Route = createFileRoute("/app/install")({
  component: InstallPage,
});

function InstallPage() {
  const navigate = useNavigate();
  const [kind, setKind] = useState<InstallKind | null>(null);
  useEffect(() => {
    setKind(installKind(readDevice()));
  }, []);
  if (kind === null) return null;
  return (
    <InstallGuide
      installed={kind === "installed"}
      {...(kind === "installed" ? {} : { kind })}
      onDone={() => {
        localStorage.setItem(IOS_WALKTHROUGH_SEEN_KEY, "1");
        navigate({ to: "/app" });
      }}
    />
  );
}
