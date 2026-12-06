// The Changes tab: what git says the lane's checkout holds that its last commit does not, each
// file's diff, and the lane's recent commits. Read when the tab opens and when asked again.
import { useEffect, useState } from "preact/hooks";
import type { Controller, LaneInfo } from "./controller";
import { Icon, Spinner } from "./icons";

interface Change { path: string; status: string; label: string }
interface Status { is_repo: boolean; branch: string | null; changes: Change[] }
interface Commit { sha: string; subject: string; when: number }
interface DiffLine { kind: string; old: number | null; new: number | null; text: string }
interface Diff { path: string; hunks: { header: string; lines: DiffLine[] }[]; note?: string | null }

/** Commits listed under the changes. */
const COMMITS = 5;
/** The daemon cuts a diff at this many lines (`MAX_DIFF_LINES`); at the cut, the screen says so. */
const CUT_AT = 3000;
const SHORT_SHA = 7;
const MS = 1000;
const MINUTE = 60;
const HOUR = 3600;
const DAY = 86_400;

/** A path of the lane's own checkout: `wt` names it when the lane has one of its own. */
export function scoped(path: string, lane: Pick<LaneInfo, "wt">, more: Record<string, string> = {}): string {
  const query = new URLSearchParams({ ...(lane.wt ? { wt: lane.wt } : {}), ...more }).toString();
  return query ? `${path}?${query}` : path;
}

/** "2h ago", from seconds since the epoch. */
export function ago(when: number, now = Date.now() / MS): string {
  const seconds = Math.max(0, now - when);
  if (seconds < MINUTE) return "just now";
  if (seconds < HOUR) return `${Math.floor(seconds / MINUTE)}m ago`;
  if (seconds < DAY) return `${Math.floor(seconds / HOUR)}h ago`;
  return `${Math.floor(seconds / DAY)}d ago`;
}

/** The one letter git's two-column status comes to, and the word for it. */
export function letter(status: string): { mark: string; kind: "add" | "del" | "mod" } {
  if (status === "??" || status.includes("A")) return { mark: "A", kind: "add" };
  if (status.includes("D")) return { mark: "D", kind: "del" };
  if (status.includes("R")) return { mark: "R", kind: "mod" };
  return { mark: "M", kind: "mod" };
}

const split = (path: string) => {
  const at = path.replace(/\/$/, "").lastIndexOf("/");
  return at < 0 ? { name: path, dir: "" } : { name: path.slice(at + 1), dir: path.slice(0, at) };
};

function FileDiff({ app, lane, path, back }: { app: Controller; lane: LaneInfo; path: string; back(): void }) {
  const [diff, setDiff] = useState<Diff | "failed">();
  useEffect(() => {
    setDiff(undefined);
    app.read<Diff>(scoped("/api/git/diff", lane, { path })).then(setDiff, () => setDiff("failed"));
  }, [path]);
  const lines = typeof diff === "object" ? diff.hunks.reduce((n, hunk) => n + hunk.lines.length, 0) : 0;
  const adds = typeof diff === "object" ? diff.hunks.reduce((n, hunk) => n + hunk.lines.filter((l) => l.kind === "add").length, 0) : 0;
  return (
    <div class="pane diff-pane">
      <div class="sub-bar">
        <button class="sub-back" onClick={back}><Icon name="back" size={20} />Changes</button>
        <span class="sub-title">{split(path).name}</span>
        {typeof diff === "object" && <span class="counts"><b class="add">+{adds}</b> <b class="del">−{lines - adds - diff.hunks.reduce((n, hunk) => n + hunk.lines.filter((l) => l.kind !== "add" && l.kind !== "del").length, 0)}</b></span>}
      </div>
      {!diff && <p class="connecting pad" role="status"><Spinner />Reading the diff…</p>}
      {diff === "failed" && <p class="failure pad" role="alert">Couldn’t read this diff. <button class="link" onClick={back}>Back</button></p>}
      {typeof diff === "object" && (
        <div class="diff-scroll">
          {diff.note && <p class="dim pad">{diff.note}</p>}
          {diff.hunks.length === 0 && !diff.note && <p class="dim pad">Binary file. Nothing to show.</p>}
          {diff.hunks.map((hunk, h) => (
            <div key={h} class="hunk">
              <p class="hunk-head">{hunk.header}</p>
              <pre class="diff-lines">{hunk.lines.map((line, i) => <span key={i} class={`dl ${line.kind}`}><i>{line.new ?? ""}</i><b>{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</b>{line.text}{"\n"}</span>)}</pre>
            </div>
          ))}
          {lines >= CUT_AT && <p class="dim pad">Showing the first 3,000 lines. The rest is on the computer.</p>}
        </div>
      )}
    </div>
  );
}

/** `counted` is told how many files changed, for the tab's own label. */
export function Changes({ app, lane, counted }: { app: Controller; lane: LaneInfo; counted(n: number): void }) {
  const [status, setStatus] = useState<Status | "failed">();
  const [commits, setCommits] = useState<Commit[]>([]);
  const [file, setFile] = useState<string>();
  const load = () => {
    setStatus(undefined);
    app.read<Status>(scoped("/api/git/status", lane)).then((read) => (setStatus(read), counted(read.changes.length)), () => setStatus("failed"));
    app.read<Commit[]>(scoped("/api/git/log", lane, { n: String(COMMITS) })).then(setCommits, () => setCommits([]));
  };
  useEffect(load, [lane.id]);
  if (file) return <FileDiff app={app} lane={lane} path={file} back={() => setFile(undefined)} />;
  if (!status) return <div class="pane"><p class="connecting pad" role="status"><Spinner />Reading changes…</p></div>;
  if (status === "failed") return <div class="pane"><p class="failure pad" role="alert">Couldn’t read changes. <button class="link" onClick={load}>Try again</button></p></div>;
  const files = status.changes;
  return (
    <div class="pane changes">
      <p class="changes-sum">{files.length === 0 ? "No changes in this lane." : `${files.length} ${files.length === 1 ? "file" : "files"} changed`}{status.branch ? ` · ${status.branch}` : ""}</p>
      {!lane.wt && <p class="note">This lane shares the project’s working tree.</p>}
      {files.length > 0 && (
        <ul class="group">
          {files.map((change) => {
            const { mark, kind } = letter(change.status);
            const { name, dir } = split(change.path);
            return (
              <li key={change.path}>
                <button class="row file" onClick={() => setFile(change.path)}>
                  <span class={`tile status ${kind}`} aria-hidden="true">{mark}</span>
                  <span class="row-text">
                    <span class="row-title">{name}</span>
                    <span class="row-sub">{dir ? `${dir} · ${change.label}` : change.label}</span>
                  </span>
                  <Icon class="chevron" name="forward" size={16} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {commits.length > 0 && (
        <>
          <h2 class="section">Recent commits</h2>
          <ul class="group">
            {commits.map((commit) => (
              <li key={commit.sha} class="row commit">
                <span class="row-text">
                  <span class="row-title">{commit.subject}</span>
                  <span class="row-sub mono">{commit.sha.slice(0, SHORT_SHA)} · {ago(commit.when)}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
