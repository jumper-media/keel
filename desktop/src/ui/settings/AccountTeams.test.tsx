// Settings › Teams says which teams this account is on and how to join one — in every state it can be in.
import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountTeamsView } from "./AccountTeams";
import { joinedLine, type TeamActions, type TeamState } from "../../accountTeams";

const actions: TeamActions = { retry() {}, join() {} };
const draw = (state: Partial<TeamState>) => renderToStaticMarkup(<AccountTeamsView state={{ busy: false, ...state }} actions={actions} />);

it("says it is checking before the gateway answers", () => {
  expect(draw({})).toContain("Checking…");
});

it("sends someone signed out to sign in instead of offering a code that can't work", () => {
  const html = draw({ teams: { state: "signed-out" } });
  expect(html).toContain("sign in with GitHub first");
  expect(html).toContain("Sign in with GitHub");
  expect(html).not.toContain("Invitation code");
});

it("lists each team with its repositories, and says which one you run", () => {
  const html = draw({ teams: { state: "ok", teams: [{ name: "Platform", admin: true, repos: ["acme/app", "acme/site"] }, { name: "Docs", admin: false, repos: [] }] } });
  expect(html).toContain("Platform");
  expect(html).toContain("you run it");
  expect(html).toContain("acme/app, acme/site");
  expect(html).toContain("No repositories yet");
  expect(html).toContain("Invitation code");
});

it("says when there is no team, and still offers the code", () => {
  const html = draw({ teams: { state: "ok", teams: [] } });
  expect(html).toContain("You’re not on a team.");
  expect(html).toContain("Invitation code");
});

it("says oyafactory.com didn't answer rather than showing an empty list", () => {
  const html = draw({ teams: { state: "unreachable" } });
  expect(html).toContain("didn’t answer");
  expect(html).not.toContain("not on a team");
});

it("passes on why a join failed, and what a join did", () => {
  expect(draw({ teams: { state: "ok", teams: [] }, failed: "This invitation is for another GitHub account." })).toContain("This invitation is for another GitHub account.");
  expect(joinedLine({ team: "Platform", repos: ["acme/app"] })).toBe("Joined Platform. Pull requests you open here on acme/app now pass its “Oya Factory” check.");
  expect(joinedLine({ team: "Docs", repos: [] })).toContain("no repositories yet");
});

it("can't send an empty code, and says it is joining", () => {
  expect(draw({ teams: { state: "ok", teams: [] } })).toMatch(/<button class="primary" type="submit" disabled="">Join<\/button>/);
  expect(draw({ teams: { state: "ok", teams: [] }, busy: true })).toContain("Joining…");
});

it("says the background service couldn't be reached, with a way to try again", () => {
  const html = draw({ error: "refused" });
  expect(html).toContain("Couldn’t reach");
  expect(html).toContain("Try again");
});
