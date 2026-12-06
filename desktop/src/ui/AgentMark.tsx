// Each coding agent's own mark, so a lane says which agent drives it at a glance.
import type { Agent } from "../store";
import { MARKS } from "../agent-marks";

/** The lane's agent as a 14px mark; decorative, the name beside it is what is read. */
export function AgentMark({ agent = "claude", size = 14 }: { agent?: Agent; size?: number }) {
  const m = MARKS[agent];
  return (
    <svg className="agent-mark" width={size} height={size} viewBox={m.box} fill={m.color} fillRule="evenodd" aria-hidden="true">
      <path d={m.d} />
    </svg>
  );
}
