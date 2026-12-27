import { lazy } from "react";
import { HashRouter, Navigate, Route, Routes } from "react-router";
import { Shell } from "./ui/Shell.tsx";

// Hash routing, so any URL reloads on GitHub Pages without a 404 trick.
// Each area is a file of its own, loaded when it is first opened (Shell waits for it).
// Each area owns everything under its path ("/season/*"); add its sub-routes inside it.
const LivePage = lazy(() => import("./features/live/LivePage.tsx").then((m) => ({ default: m.LivePage })));
const PlayersPage = lazy(() => import("./features/players/PlayersPage.tsx").then((m) => ({ default: m.PlayersPage })));
const SeasonPage = lazy(() => import("./features/season/SeasonPage.tsx").then((m) => ({ default: m.SeasonPage })));
const StatusPage = lazy(() => import("./features/status/StatusPage.tsx").then((m) => ({ default: m.StatusPage })));
const StyleguidePage = lazy(() => import("./features/styleguide/StyleguidePage.tsx").then((m) => ({ default: m.StyleguidePage })));

export function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<Navigate to="/season" replace />} />
          <Route path="live/*" element={<LivePage />} />
          <Route path="season/*" element={<SeasonPage />} />
          <Route path="players/*" element={<PlayersPage />} />
          <Route path="status" element={<StatusPage />} />
          <Route path="styleguide" element={<StyleguidePage />} />
          <Route path="*" element={<Navigate to="/season" replace />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
