import React from "react";
import { BRAND } from "./brand";
import { FloatingPill } from "./components/FloatingPill";
import { Dashboard } from "./components/Dashboard";
import { VisionOverlay } from "./components/VisionOverlay";
import { I18nProvider } from "./i18n/I18nContext";

export const App: React.FC = () => {
  const params = new URLSearchParams(window.location.search);
  const windowType = params.get("window") || "dashboard";

  if (windowType === "pill") {
    document.title = `${BRAND.folder}PillOverlay`;
    return (
      <I18nProvider>
        <FloatingPill />
      </I18nProvider>
    );
  }

  if (windowType === "vision") {
    document.title = `${BRAND.folder}VisionOverlay`;
    return (
      <I18nProvider>
        <VisionOverlay />
      </I18nProvider>
    );
  }

  document.title = BRAND.app;
  return (
    <I18nProvider>
      <Dashboard />
    </I18nProvider>
  );
};
