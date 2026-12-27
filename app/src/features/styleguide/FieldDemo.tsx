import { useEffect, useMemo, useState } from "react";
import { leagueSchema, passPlay, playsFileSchema, runPlay, stripsSchema, type League, type PlaysFile, type Strips } from "../../../../shared/players.ts";
import { loadData } from "../../lib/data.ts";
import type { FieldView } from "../../lib/prefs.ts";
import { PassField } from "../../ui/field/PassField.tsx";
import { passPeak, PassSideView, RunSideView, SmallStrip } from "../../ui/field/SideView.tsx";
import { PASS_EXTENT, RUN_EXTENT, smallPeak } from "../../ui/field/strips.ts";
import { Card, Notice } from "../../ui/primitives.tsx";
import css from "./Styleguide.module.css";

// The field in every form on real plays: a finished season, so it never changes under a review.
const SEASON = 2025;
const QB = { id: "00-0026498", name: "Matthew Stafford" };
const WR = { id: "00-0039075", name: "Puka Nacua" };
const TE = { id: "00-0030506", name: "Travis Kelce" };
const RB = { id: "00-0036223", name: "Jonathan Taylor" };
const NOTE = `${SEASON} regular season`;

interface Data { league: League; strips: Strips; qb: PlaysFile; wr: PlaysFile; te: PlaysFile; rb: PlaysFile }
const passes = (f: PlaysFile, k: "throws" | "targets") => (f[k]?.plays ?? []).map((t) => passPlay(f, t)).filter((p) => p.game.seasonType === "reg");

async function load(): Promise<Data | "missing"> {
  const plays = (id: string) => loadData(`players/${SEASON}/plays/${id}.json`, playsFileSchema);
  const [league, strips, qb, wr, te, rb] = await Promise.all([
    loadData(`players/${SEASON}/league.json`, leagueSchema), loadData(`players/${SEASON}/strips.json`, stripsSchema), plays(QB.id), plays(WR.id), plays(TE.id), plays(RB.id),
  ]);
  if (league.state !== "ok" || strips.state !== "ok" || qb.state !== "ok" || wr.state !== "ok" || te.state !== "ok" || rb.state !== "ok") return "missing";
  return { league: league.data, strips: strips.data, qb: qb.data, wr: wr.data, te: te.data, rb: rb.data };
}

export function FieldDemo() {
  const [data, setData] = useState<Data | "loading" | "missing">("loading");
  useEffect(() => void load().then(setData), []);
  if (typeof data !== "string") return <Fields data={data} />;
  return <Card title="Field">{data === "loading" ? <Notice title="Loading plays" /> : <Notice title="No plays to show">The play lists could not be loaded.</Notice>}</Card>;
}

function Fields({ data }: { data: Data }) {
  const [view, setView] = useState<FieldView>("broadcast");
  const { throws, wr, te, runs, peak } = useMemo(() => {
    const [a, b] = [passes(data.wr, "targets"), passes(data.te, "targets")];
    return {
      throws: passes(data.qb, "throws"), wr: a, te: b, peak: Math.max(passPeak(a), passPeak(b)),
      runs: (data.rb.runs?.plays ?? []).map((t) => runPlay(data.rb, t)).filter((r) => r.game.seasonType === "reg" && !r.scramble),
    };
  }, [data]);
  const { passing, receiving, rushing } = data.strips.reg;
  const small = [{ who: QB, table: passing, noun: "throws" }, { who: WR, table: receiving, noun: "targets" }, { who: TE, table: receiving, noun: "targets" }];
  const most = (s: (typeof passing)[string] | undefined) => (s ? smallPeak(s, PASS_EXTENT) : 1);
  const receiverPeak = Math.max(most(receiving[WR.id]), most(receiving[TE.id]));
  const run = rushing[RB.id];
  return (
    <div className={css.stack}>
      <Card title={`Field: ${QB.name}, ${NOTE}`}>
        <PassField label={`${QB.name}, ${NOTE}`} plays={throws} view={view} onView={setView} league={data.league.reg.passing} leftOut={data.qb.throws?.leftOut.reg} />
      </Card>
      <Card title={`Side view, two players on one scale: ${WR.name} and ${TE.name}`}>
        <div className={css.stack}>
          <h3>{WR.name}</h3>
          <PassSideView label={`${WR.name}, ${NOTE}`} noun="target" plays={wr} extent={PASS_EXTENT} peak={peak} leftOut={data.wr.targets?.leftOut.reg} />
          <h3>{TE.name}</h3>
          <PassSideView label={`${TE.name}, ${NOTE}`} noun="target" plays={te} extent={PASS_EXTENT} peak={peak} leftOut={data.te.targets?.leftOut.reg} />
        </div>
      </Card>
      <Card title={`Side view of runs: ${RB.name}, ${NOTE}`}>
        <RunSideView label={`${RB.name}, ${NOTE}`} plays={runs} league={data.league.reg.rushing} leftOut={data.rb.runs?.leftOut.reg} />
      </Card>
      <Card title="Small strips, for a table row">
        <p className={css.note}>Three rows for left, middle and right, by depth; seven for the gaps, by yards. The two receivers share one scale.</p>
        <div className={css.strips}>
          {small.map(({ who, table, noun }) => {
            const strip = table[who.id];
            return strip && (
              <div key={who.id}>
                <span>{who.name}, {noun}</span>
                <SmallStrip name={who.name} strip={strip} peak={noun === "targets" ? receiverPeak : most(strip)} />
              </div>
            );
          })}
          {run && (
            <div>
              <span>{RB.name}, runs</span>
              <SmallStrip name={RB.name} strip={run} peak={smallPeak(run, RUN_EXTENT)} />
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
