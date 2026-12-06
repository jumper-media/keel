// The second screen: the projects open on the computer and the lanes in each, as inset grouped
// lists under a large title, each row a status tile, the lane's name and what it is doing.
import type { ComponentChildren } from "preact";
import { closedBecause, laneState, readOnly, type LaneInfo, type Project, type State } from "./controller";
import { Icon, Spinner, type IconName } from "./icons";
import { NOT_YET } from "./words";

type LaneState = ReturnType<typeof laneState>;

/** The words for a lane's state: short for the lane's own title bar, longer under a row. */
export const STATE_WORD: Record<LaneState, string> = { needs: "Needs you", working: "Working", idle: "Idle" };
const STATE_LINE: Record<LaneState, string> = { needs: "Waiting for your answer", working: "Working…", idle: "Idle" };
const STATE_ICON: Record<LaneState, IconName> = { needs: "alert", working: "sparkle", idle: "check" };

/** The rounded square that says a lane's state at a glance. */
export function StateTile({ state }: { state: LaneState | "closed" }) {
  if (state === "working") return <span class="tile working"><Spinner size={18} /></span>;
  return <span class={`tile ${state}`}><Icon name={state === "closed" ? "laptop" : STATE_ICON[state]} size={18} /></span>;
}

/** The short tag a lane the phone cannot open carries; `closedBecause` says the whole reason. */
function tag(lane: LaneInfo): string {
  return readOnly(lane) && !(lane.isolated && !lane.wt) ? "Nothing to show yet" : "Not started · send its first message on your computer";
}

/** Under an open lane's title: what it is doing, and on a terminal lane at rest, that it is one. */
function line(lane: LaneInfo, state: LaneState): string {
  if (state !== "idle" || !readOnly(lane)) return STATE_LINE[state];
  return `${lane.interface === "terminal" ? "Terminal" : "Outside Oya Factory"} · idle`;
}

function LaneRow({ project, lane }: { project: Project; lane: LaneInfo }) {
  const state = laneState(project, lane);
  const closed = closedBecause(lane);
  const title = lane.title || "Untitled";
  if (closed)
    return (
      <li class="row closed" aria-disabled="true" aria-label={`${title}: ${closed}`}>
        {state === "needs" ? <StateTile state="needs" /> : <span class="tile closed"><Icon name={lane.interface === "terminal" ? "terminal" : "laptop"} size={18} /></span>}
        <span class="row-text">
          <span class="row-title">{title}</span>
          <span class={`row-sub${state === "needs" ? " needs" : ""}`}>{state === "needs" ? "Waiting for your answer on the computer" : tag(lane)}</span>
        </span>
      </li>
    );
  return (
    <li>
      <a class="row" href={`#lane/${project.id}/${encodeURIComponent(lane.id)}`}>
        <StateTile state={state} />
        <span class="row-text">
          <span class="row-title">{title}</span>
          <span class={`row-sub ${state}`}>{line(lane, state)}</span>
        </span>
        <Icon class="chevron" name="forward" size={16} />
      </a>
    </li>
  );
}

const ORDER: Record<LaneState, number> = { needs: 0, working: 1, idle: 2 };

function ProjectGroup({ project }: { project: Project }) {
  // What needs the person first, then what is working, then the rest; lanes that live on the
  // computer after them, quieter.
  const open = project.lanes.filter((l) => !closedBecause(l)).sort((a, b) => ORDER[laneState(project, a)] - ORDER[laneState(project, b)]);
  const lanes = [...open, ...project.lanes.filter((l) => closedBecause(l))];
  return (
    <section class="project">
      <h2>{project.name}</h2>
      {lanes.length === 0 ? (
        <p class="empty dim">No lanes open in this project.</p>
      ) : (
        <ul class="group">{lanes.map((lane) => <LaneRow key={lane.id} project={project} lane={lane} />)}</ul>
      )}
    </section>
  );
}

/** "1 needs you · 2 working · 3 idle", leaving out what there is none of. */
export function summary(projects: Project[]): string {
  const count: Record<LaneState, number> = { needs: 0, working: 0, idle: 0 };
  for (const project of projects) for (const lane of project.lanes) count[laneState(project, lane)]++;
  const said: [number, string][] = [[count.needs, count.needs === 1 ? "needs you" : "need you"], [count.working, "working"], [count.idle, "idle"]];
  return said.filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`).join(" · ");
}

/** `top` is said under the title (a connection that stopped); `notice` after the lanes (the
 *  app's offer of notifications), where it does not stand between the person and their lanes. */
export function HomeScreen({ state, top, notice, retry }: { state: State; top?: ComponentChildren; notice?: ComponentChildren; retry(): void }) {
  const { projects, name } = state;
  const away = state.status.kind === "reconnecting";
  return (
    <main class={`home${away ? " away" : ""}`}>
      <header class="home-head">
        {away ? (
          <p class="eyebrow away" role="status"><span class="dot" />Reconnecting… <button class="link" onClick={retry}>Try now</button></p>
        ) : (
          <p class="eyebrow"><span class="dot" />{name}</p>
        )}
        <h1 tabIndex={-1}>Lanes</h1>
        {projects && projects.length > 0 && <p class="summary">{summary(projects) || "No lanes open"}</p>}
        {top}
      </header>
      <div class="home-body">
        {!projects && <p class="connecting pad" role="status"><Spinner />Reading what’s open on {name}…</p>}
        {projects?.length === 0 && (
          <div class="empty">
            <h2>No projects are open on {name}.</h2>
            <p class="dim">Open one in Oya Factory and it appears here.</p>
          </div>
        )}
        {projects?.map((project) => <ProjectGroup key={project.id} project={project} />)}
        {notice}
        <p class="foot">{NOT_YET}</p>
      </div>
    </main>
  );
}
