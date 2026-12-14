// The add-in ships no Tailwind build: every utility it renders has to have been
// emitted into this stylesheet by the host build, which scans `src/` for the
// literal strings (see the content glob in frontend/tailwind.config.ts). Rows
// no longer rely on that coincidence — they render the host's `Row`, so their
// geometry, hover and focus recipes arrive with the component and a host edit
// cannot leave a copied string behind with nothing emitting its classes.
import "@erato/frontend/library.css";
import "./styles.css";
import {
  AppErrorBoundary,
  BrandingOverviewPage,
  I18nProvider,
  applyComponentKitRegistrations,
  installChunkLoadRecovery,
  installComposeDraftReloadKeeper,
  installUpdateCheck,
  showUpdateAvailableNotice,
} from "@erato/frontend/library";
import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { injectFrontendEnv } from "./app/env";
import { AddinSetupRoute } from "./pages/AddinSetupPage";

const ExcelApp = lazy(() => import("./excel/ExcelApp"));
const OutlookApp = lazy(() => import("./outlook/OutlookApp"));
const PowerPointApp = lazy(() => import("./powerpoint/PowerPointApp"));
const TeamsApp = lazy(() => import("./teams/TeamsApp"));
const WordApp = lazy(() => import("./word/WordApp"));

injectFrontendEnv();
installChunkLoadRecovery({ updateWaiting: showUpdateAvailableNotice });
// A pane stays open for days: it looks for a newer version on focus, every 30 minutes and after
// it refused a field a newer server sent, and offers the reload.
installUpdateCheck({ updateAvailable: showUpdateAvailableNotice });
// Before the first render, so the composer mounts with the kept draft.
installComposeDraftReloadKeeper();

// Kit scripts have executed by now (document order). Host routes add their
// own contributions synchronously when their lazy module is selected.
applyComponentKitRegistrations();

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Could not find root element");
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <BrowserRouter basename="/office-addin">
      <AppErrorBoundary>
        <Routes>
          <Route
            path="/"
            element={
              <Suspense fallback={null}>
                <OutlookApp />
              </Suspense>
            }
          />
          <Route
            path="/teams"
            element={
              <Suspense fallback={null}>
                <TeamsApp />
              </Suspense>
            }
          />
          <Route
            path="/word"
            element={
              <Suspense fallback={null}>
                <WordApp />
              </Suspense>
            }
          />
          <Route
            path="/excel"
            element={
              <Suspense fallback={null}>
                <ExcelApp />
              </Suspense>
            }
          />
          <Route
            path="/powerpoint"
            element={
              <Suspense fallback={null}>
                <PowerPointApp />
              </Suspense>
            }
          />
          <Route
            path="/branding-overview"
            element={
              <I18nProvider>
                <BrandingOverviewPage />
              </I18nProvider>
            }
          />
          <Route path="/setup" element={<AddinSetupRoute />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppErrorBoundary>
    </BrowserRouter>
  </React.StrictMode>,
);
