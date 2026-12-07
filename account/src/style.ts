// The account pages' own stylesheet, served at /account.css beside the site's. The site's
// tokens and fonts come from /styles.css; this adds the cards, the status pill and buttons that
// look like the site's whether they are links or form buttons (a <button> otherwise keeps the
// browser's own face, which is what these pages first shipped with).
export const CSS = `
.acct { width: min(720px, 100% - 40px); margin: 56px auto 96px; display: grid; gap: 20px; }
.auth { width: min(440px, 100% - 40px); margin: 96px auto 120px; }
.card { background: var(--raised); border-radius: 20px; padding: 28px; box-shadow: inset 0 0 0 1px var(--hairline); }
.card h1, .card h2 { margin: 0; letter-spacing: -0.01em; }
.card h1 { font-size: 30px; line-height: 1.2; }
.card h2 { font-size: 20px; }
.card p { margin: 0; color: var(--dim); }
.card-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.stack { display: grid; gap: 18px; }
.center { text-align: center; justify-items: center; }
.logo { width: 52px; height: 52px; }

.who { display: flex; align-items: center; gap: 16px; padding: 4px 4px 8px; }
.who img { width: 48px; height: 48px; border-radius: 50%; background: var(--raised); box-shadow: inset 0 0 0 1px var(--hairline); }
.who .name { flex: 1; min-width: 0; }
.who .name small { display: block; color: var(--dim); font-size: 13px; }
.who .name b { font-size: 20px; }

.pill { display: inline-flex; align-items: center; gap: 7px; height: 28px; padding: 0 12px; border-radius: 999px; font-size: 13px; font-weight: 600; background: color-mix(in srgb, var(--paper) 8%, transparent); color: var(--dim); white-space: nowrap; }
.pill::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.pill.on { color: var(--lime); background: color-mix(in srgb, var(--lime) 12%, transparent); }
.pill.warn { color: #f5b14c; background: color-mix(in srgb, #f5b14c 12%, transparent); }
.pill.bad { color: #f2554a; background: color-mix(in srgb, #f2554a 12%, transparent); }

.price { display: flex; align-items: baseline; gap: 6px; margin: 4px 0 2px !important; color: var(--text) !important; }
.price b { font-size: 40px; letter-spacing: -0.02em; line-height: 1; }
.perks { list-style: none; margin: 18px 0 22px; padding: 0; display: grid; gap: 10px; }
.perks li { display: flex; gap: 10px; align-items: flex-start; color: var(--text); font-size: 15px; }
.perks li::before { content: ""; flex: none; width: 18px; height: 18px; margin-top: 3px; border-radius: 50%; background: color-mix(in srgb, var(--lime) 16%, transparent) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 18 18'%3E%3Cpath d='M5 9.5l2.5 2.5L13 6.5' fill='none' stroke='%23cdf01e' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / 18px no-repeat; }
.status { margin-top: 6px !important; }
.actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 22px; align-items: center; }
.actions:empty { display: none; }
.note { font-size: 14px; }

form.inline { display: inline; margin: 0; }
.auth form.inline { display: block; width: 100%; }
.auth .fine form.inline { display: inline; width: auto; }
.auth .who { justify-content: center; text-align: left; }
.btn { appearance: none; border: 0; margin: 0; font: 600 15px/1 var(--font); color: var(--text); background: transparent; display: inline-flex; align-items: center; justify-content: center; gap: 10px; height: 46px; padding: 0 22px; border-radius: 999px; text-decoration: none; cursor: pointer; box-shadow: inset 0 0 0 1px var(--hairline); transition: background 160ms, transform 160ms; }
.btn:hover { background: color-mix(in srgb, var(--paper) 6%, transparent); }
.btn.primary { background: var(--lime); color: var(--ink); box-shadow: none; }
.btn.primary:hover { background: color-mix(in srgb, var(--lime) 88%, var(--paper)); transform: translateY(-1px); }
.btn.wide { width: 100%; }
.btn svg { width: 20px; height: 20px; }
.quiet { appearance: none; border: 0; background: none; padding: 6px 2px; font: 500 14px var(--font); color: var(--dim); cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
.quiet:hover { color: var(--text); }

.list { list-style: none; margin: 0; padding: 0; }
.list li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 0; border-top: 1px solid var(--hairline); }
.list li:first-child { border-top: 0; padding-top: 4px; }
.list .what { display: flex; align-items: center; gap: 12px; }
.list .what small { display: block; color: var(--dim); font-size: 13px; }
.icon { flex: none; width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; background: color-mix(in srgb, var(--paper) 7%, transparent); }
.icon svg { width: 18px; height: 18px; color: var(--dim); }
.count { color: var(--dim); font-size: 14px; }
.howto { margin: 16px 0 0; padding: 0; list-style: none; counter-reset: s; display: grid; gap: 12px; }
.howto li { counter-increment: s; display: flex; gap: 12px; align-items: baseline; color: var(--text); font-size: 15px; }
.howto li::before { content: counter(s); flex: none; width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 700; color: var(--ink); background: var(--lime); }
.fine { font-size: 13px; color: var(--dim); text-align: center; }
.fine a { color: var(--dim); }
.alert { color: #f2554a !important; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.card h3 { margin: 26px 0 8px; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: var(--dim); }
.card h3:first-of-type { margin-top: 4px; }
.list .what img { width: 32px; height: 32px; border-radius: 50%; }
.checks label { cursor: pointer; }
.checks input { width: 18px; height: 18px; accent-color: var(--lime); }
.invite { margin-top: 18px; display: grid; gap: 8px; }
.invite label { font-size: 14px; color: var(--dim); }
.invite .row { display: flex; gap: 10px; }
.invite input { flex: 1; min-width: 0; height: 46px; padding: 0 16px; border-radius: 12px; border: 0; font: 15px var(--font); color: var(--text); background: color-mix(in srgb, var(--paper) 6%, transparent); box-shadow: inset 0 0 0 1px var(--hairline); }
.invite input:focus-visible { outline: 2px solid var(--lime); outline-offset: 2px; }
.require { margin-top: 14px; font-size: 14px; color: var(--dim); }
.require summary { cursor: pointer; color: var(--text); }
.require p { margin: 10px 0 !important; }
.links { margin: 0; padding-left: 18px; }
.links a { color: var(--dim); }
.code { font: 600 26px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.06em; color: var(--text) !important; padding: 14px 18px; border-radius: 12px; background: color-mix(in srgb, var(--paper) 6%, transparent); user-select: all; }
.auth .howto { text-align: left; }
@media (max-width: 520px) { .card { padding: 22px; border-radius: 16px; } .acct { margin-top: 28px; } .auth { margin-top: 48px; } .price b { font-size: 34px; } }
`;
