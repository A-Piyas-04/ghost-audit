# Security policy

## Reporting a vulnerability

Please do not open a public issue for security problems. Use the repository's private vulnerability reporting ("Security" tab, then "Report a vulnerability") once it is enabled on the hosting repository. Until the maintainers publish another contact, that is the only channel. Include the affected version, a reproduction and the impact you expect.

## Scope and design assumptions

GhostAudit drives a real browser against an application and can reset a database. These safeguards are intended behaviour. A way around any of them is a vulnerability:

- **Runtime scans only touch loopback origins** with an explicit port, and only after the explicit `mode: "disposable-fixture"` opt-in. Requests to other origins are aborted.
- **Deep mode resets only verified disposable fixtures.** The fixture-json adapter works only in `ghostaudit-*` directories under the OS temp dir. The postgres adapter connects only to loopback and refuses databases without the matching `ghostaudit_fixture` identity row. Every reset is verified against the seed digest.
- **Destructive, logout, purchase, send and upload controls are never clicked.** Form submits run only as approved journeys.
- **Reports are sanitized.** No cookies, auth headers, request or response bodies, clipboard contents or form values are stored. Query strings and secret-looking values are redacted from URLs and messages.
- **The dashboard listens on 127.0.0.1 only** and requires a per-session token, a loopback Host header and, for state changes, a matching Origin. It serves a restrictive CSP.
- **No outbound messages by default.** PR comments are rendered to a file. Slack/Discord delivery needs an enabled channel, a webhook env var and `--send`.
- **No runtime LLM.** The AI provider interface ships only an offline mock.

## Out of scope

- Running GhostAudit against systems you are not authorized to test, or pointing it at production data. The tool refuses non-loopback origins, but you are responsible for what runs on your loopback.
- Vulnerabilities in the application under test.

## Supported versions

Only the latest 0.x release receives fixes.
