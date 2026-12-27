import { useEffect, useMemo, useState } from "react";
import { leagueSchema, passPlay, playsFileSchema, type League, type PlaysFile } from "../../../../shared/players.ts";
import { loadData } from "../../lib/data.ts";
import { Field, type FieldCamera } from "../../ui/field/Field.tsx";
import { Card, Notice } from "../../ui/primitives.tsx";

// The field on real plays: a finished season, so it never changes under a review.
const SEASON = 2025;
const WHO = { id: "00-0026498", name: "Matthew Stafford" };

export function FieldDemo() {
  const [data, setData] = useState<{ plays: PlaysFile; league: League } | "loading" | "missing">("loading");
  const [camera, setCamera] = useState<FieldCamera>("broadcast");
  useEffect(() => {
    void Promise.all([loadData(`players/${SEASON}/plays/${WHO.id}.json`, playsFileSchema), loadData(`players/${SEASON}/league.json`, leagueSchema)]).then(([p, l]) =>
      setData(p.state === "ok" && l.state === "ok" ? { plays: p.data, league: l.data } : "missing"),
    );
  }, []);
  const throws = useMemo(() => (typeof data === "string" ? [] : (data.plays.throws?.plays ?? []).map((t) => passPlay(data.plays, t)).filter((p) => p.game.seasonType === "reg")), [data]);
  return (
    <Card title={`Field: ${WHO.name}, ${SEASON} regular season`}>
      {data === "loading" && <Notice title="Loading plays" />}
      {data === "missing" && <Notice title="No plays to show">The play list could not be loaded.</Notice>}
      {typeof data !== "string" && (
        <Field label={`${WHO.name}, ${SEASON} regular season`} plays={throws} camera={camera} onCamera={setCamera} league={data.league.reg.passing} leftOut={data.plays.throws?.leftOut.reg} />
      )}
    </Card>
  );
}
