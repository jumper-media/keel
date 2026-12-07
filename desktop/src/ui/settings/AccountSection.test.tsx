// Settings › Account offers signing in with GitHub whatever the 4G choice, and says each state.
import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountView } from "./AccountSection";
import type { Account } from "../../devices";

const noop = () => {};
const draw = (account?: Account, error?: string) => renderToStaticMarkup(<AccountView account={account} error={error} busy={false} signIn={noop} cancel={noop} signOut={noop} />);

it("offers sign-in to someone signed out, saying what it is for", () => {
  const html = draw({ state: "signed-out" });
  expect(html).toContain("Sign in with GitHub");
  expect(html).toContain("join your team");
});

it("says why the last sign-in failed", () => {
  expect(draw({ state: "signed-out", error: "timed-out" })).toContain("wasn’t finished in 5 minutes");
});

it("waits for the browser with a way out", () => {
  const html = draw({ state: "signing-in" });
  expect(html).toContain("Waiting for you to sign in");
  expect(html).toContain(">Cancel</button>");
});

it("names who is signed in and offers signing out", () => {
  const html = draw({ state: "signed-in", email: "rhkiswani" });
  expect(html).toContain("Signed in as rhkiswani.");
  expect(html).toContain(">Sign out</button>");
  expect(html).not.toContain("Sign in with GitHub");
});

it("asks an older oyabrowser.com sign-in to sign in again", () => {
  expect(draw({ state: "signed-in", legacy: true })).toContain("Sign in with GitHub");
});

it("says checking until the gateway answers, and its error when it doesn't", () => {
  expect(draw()).toContain("Checking…");
  expect(draw(undefined, "refused")).toContain("refused");
});
