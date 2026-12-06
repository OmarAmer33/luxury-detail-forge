import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { InstallGuide } from "@/components/owner/InstallGuide";
import { IOS_WALKTHROUGH_SEEN_KEY, isStandalone, readDevice } from "@/lib/owner/standalone";

export const Route = createFileRoute("/app/install")({
  component: InstallPage,
});

function InstallPage() {
  const navigate = useNavigate();
  const [installed, setInstalled] = useState<boolean | null>(null);
  useEffect(() => {
    setInstalled(isStandalone(readDevice()));
  }, []);
  if (installed === null) return null;
  return (
    <InstallGuide
      installed={installed}
      onDone={() => {
        localStorage.setItem(IOS_WALKTHROUGH_SEEN_KEY, "1");
        navigate({ to: "/app" });
      }}
    />
  );
}
