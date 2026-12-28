import { Link, Route, Routes } from "react-router";
import { Notice } from "../../ui/primitives.tsx";
import { Game } from "./Game.tsx";
import { Slate } from "./Slate.tsx";
import { LiveProvider } from "./useLive.tsx";

// The Live area (plan 9): the week's slate (M2-5) and one game (M2-6). Whatever these
// pages draw comes from `useDelayed()` (plan 9.3), never from the feed's newest data.
export function LivePage() {
  return (
    <LiveProvider>
      <Routes>
        <Route index element={<Slate />} />
        <Route path="game/:id" element={<Game />} />
        <Route
          path="*"
          element={
            <Notice title="There is no page at this address">
              <Link to="/live">See this week’s games</Link>
            </Notice>
          }
        />
      </Routes>
    </LiveProvider>
  );
}
