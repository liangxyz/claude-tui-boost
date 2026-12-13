# Changelog

## 0.2.20-fork.5: Retry, stream and installation fixes

- Recheck tool replies after session waits and evict one old completion at capacity.
- Handle SSE write failures and report late quota errors in the stream.
- Reuse verified PDF page counts across reads of the same document in a run.
- Resolve custom WSL mounts and hoisted wrapper dependencies.

## 0.2.20-fork.4: PDF attachments and request validation

- Let the active Claude session read the page count, page text or page image of an original inline PDF via a run-scoped reader. PDF reads use Poppler on the Runtime host.
- Return an explicit error for unsupported attachments and missing named tool choices before starting a model turn.

## 0.2.20-fork.3 — request guards, Runtime lifecycle and WSL launch fixes

- Run credential interception, request validation, safeguards beta resolution and explicit read-only recovery detection in one shared step before the lite/inner split. Explicit read-only recovery qualifies with a matching dirty checkpoint; other marker requests keep the ordinary route and their tools.
- Keep native stop reasons: output/context-limit cut-offs end with `max_tokens` and refusals with `refusal`; a cut-off during a tool request, a native error and a missing terminal result return errors on both JSON and SSE.
- Bound Runtime shutdown: 503 with `Retry-After: 1` for new requests, parallel run interruption within 6 seconds, up to 4 seconds for `http.Server.Shutdown`, a 15-second supervisor grace, and a lock-free interrupt handle published at launch.
- Tie the Runtime to its owner through `--exit-on-stdin-eof`, lock its state directory with `.runtime.lock`, remove its own `port` file on exit, give each SSE write a 5-second deadline, and return 410 to MCP callbacks that reach an ended run.
- Pass the account signing key as the first stdin line (`--managed-key-stdin`) to the supervisor and shared owner; publish `.managed-live` atomically through a temporary file and `link()`; clear the plugin's Runtime caches on disconnect and pass the disconnect reason to the host.
- Launch WSL with one Linux-native `PATH`, the distribution user's `HOME` for private state, and all seven boolean switches. `magpie-tui-doctor` recognises the fork, upstream and legacy install specs; the publish workflow reads its version from `package.json`.
- Rebuild all eight Runtime/MCP Helper executables with Go 1.27.2 from this source.

## 0.2.20-fork.2 — shared managed Runtime across plugin hosts

- Give each plugin host an authenticated attach client to one account-owned Runtime supervisor, using the same saved account and normalized configuration-directory path. Independent conversations retain their existing Runtime session boundaries.
- Keep the owner in an independent Unix session with all three standard streams detached from the creating host. A retiring host releases only its connection; the last authenticated client triggers bounded Runtime cleanup.
- Serialize state ownership initialization and stale-claim recovery with startup-only coordination keyed by the existing parent directory's BigInt device/inode metadata. Keep private DrvFS discovery specific to the established state directory, while retaining live/unknown claim, account, configuration and path protections.
- Preserve fixed lifecycle errors across IPC frame coalescing and fragmentation. Keep original state-path checks and the existing Runtime endpoint for the lifetime of the shared owner.
- Reuse all eight Runtime/MCP Helper executables from `0.2.20-fork.1`; this release changes managed JavaScript and documentation, with zero Go source changes or rebuilds.
- Verification: 13 selected existing cases passed; the Node two-host lifecycle passed as an individually recorded scenario; the final five-scenario Bun command and helper/frame checks exited 0. Identity derivation used fixed synthetic values and the Runtime was a local HTTP fixture. Real account authentication, native model inference, full-suite reruns and native macOS/WSL/DrvFS checks remain separate from this evidence.
- Update at an idle boundary. Existing pre-shared supervisors retain their active work and claim until retirement; successful attachment requires the same configuration-directory spelling. Automatic owner recovery, endpoint migration and cross-alias attachment remain outside this release.

## 0.2.20-fork.1 — paginated imports and native-turn cleanup

- Route oversized imported text through a private run-scoped MCP archive reader with exact UTF-8 pages, retaining short inline imports, original client messages, tool records and private image handling.
- Keep private archive tools available during live external-tool continuations and independent compaction, with explicit unavailable responses outside the archive's native run.
- Coordinate native process reaping with bounded output draining and allow conversation wait cancellation during idle/parked teardown while preserving live ownership.
- Rebuild all eight Runtime/MCP Helper targets and publish the installable fork package with the updated platform inventory.

## 0.2.19-fork.1 — complete bundled history-import and supervisor fixes

- Ship rebuilt Runtime and MCP Helper executables for Linux/macOS, amd64/arm64, from the fork source with Go 1.27.2.
- Include opt-in archive-style history import (`MAGPIE_CLAUDE_HISTORY_IMPORT=1`), preserving verified native continuations and historical tool records; oversized imported prompts return HTTP 413 at the 512 KiB UTF-8 input budget.
- Recognize confirmed Linux Z/X supervisor exit states when recovering stale managed claims; preserve live-process, permission and unknown-state protections.
- Use `package-assets.json` for executable inventory, target format/architecture and byte counts; align pack/CI/release scripts and the existing release contract test with this fork's zero-digest packaging convention.
- Install through `github:liangxyz/claude-tui-boost`; the package carries the executable implementation alongside its JavaScript integration. Historical upstream release notes below remain reference material.


## 0.2.18 — verify lite restore prefix before resuming and preserve replacement liveOuter ownership (#27, #28) (2026-11-03)

- **Verify prefix on lite cold-start restore (#27, thanks @AlgernonYin):** `startLite` now resumes a saved native session only when the checkpoint's conversation hash (`ConvKey`) verifies against the request (`interactiveRestoreExact`, or `interactiveRestoreCompanion` with a verified `ConvKey` prefix). Anchor-only matches where the client modified or replaced messages before the last assistant reply now fall through to `liteSeed` and rebuild from the request instead of resurrecting replaced native history.
- **Preserve replacement `liveOuter` ownership when a prior run finishes (#28, thanks @AlgernonYin):** `subscriptionBridge.removeRun` now deletes `b.liveOuter[key]` only when `b.liveOuter[key] == run`, preventing a late-finishing superseded run from clearing its active replacement's outer-session slot.

## 0.2.17 — prompt-cache breakpoint on rebuilt sessions, stale supervisor lock recovery, and nologin tmux launch (#21, #22, #23) (2026-10-31)

- **Prompt-cache mark on rebuilt transcripts (#23, thanks @AlgernonYin):** Rebuilt sessions (`liteSeed` → `writeClaudeTranscript`) now place one `cache_control: {type: "ephemeral", ttl: "1h"}` breakpoint on the last eligible client block (stepping at most 18 positions past a remembered mark so it stays within Anthropic's 20-block lookback window). Automatically disables marking if Anthropic ever rejects a `cache_control` block count; `MAGPIE_CLAUDE_REBUILD_CACHE_MARK=0` turns it off explicitly.
- **Release superseded stateless runs (#23, thanks @AlgernonYin):** When a stateless request carries tool results that a parked run is waiting on but does not continue that run, the superseded parked run is aborted in the background immediately instead of holding its process until `interactiveParkLongest`.
- **Recover stale `.managed-live` supervisor lock after host reboot/crash (#22, thanks @AlgernonYin):** `managed-runtime-supervisor.mjs` records the OS boot ID alongside `<pid> <timestamp>` and reclaims an existing `.managed-live` file when the claiming process is proven dead (`ESRCH` or a previous Linux `boot_id`), while still refusing live or ambiguous claims.
- **Explicit `/bin/sh -c` for `tmux new-session` (#21, thanks @AlgernonYin):** Pass `"/bin/sh", "-c", launchCommand` as separate arguments to `tmux new-session` so tmux uses its `execvp()` path rather than the service account's passwd login shell (fixing immediate exit under `/usr/sbin/nologin`).

## 0.2.16 — allow win32 in package.json os field and sync documentation (2026-10-23)

- Add `win32` to `package.json#os` (`["darwin", "linux", "win32"]`) so npm/Bun on Windows does not reject plugin installation with `EBADPLATFORM`.
- Synchronize `TECHNICAL_REFERENCE.md`, `FIRST_CONNECT.md`, `COMPATIBILITY.md`, `HOST_COMPATIBILITY.md` and `README` guides with `v0.2.14`–`v0.2.16` behavior (32 MiB request limit / HTTP 413 and Windows WSL2 automatic bridge).

## 0.2.15 — Windows (WSL2) automatic bridge support (2026-10-23)

- When Magpie runs on native Windows (`win32`), managed mode now bridges automatic sign-in, the supervised Go Runtime, MCP helper, tmux wrapper and `/usage` quota reads into the default WSL2 Linux distribution via `wsl.exe` over `127.0.0.1` loopback.
- Windows setup opens Windows Terminal (`wt.exe`) or `cmd.exe /c start wsl.exe`, translates drive paths (`C:\...` ↔ `/mnt/c/...`), stages Linux executables and 0600 runtime state onto the WSL2 Linux filesystem when `/mnt/*` DrvFs lacks POSIX permission bits, and relaxes host-side `0o600`/`0o700` mode checks on `win32`.

## 0.2.14 — 32 MiB requests; oversized requests answered as 413 (2026-10-23)

- The plugin and the Runtime now accept requests up to 32 MiB, Anthropic's own request ceiling (16 MiB before). A long Claude Desktop or Science conversation that has read dozens of screenshots exceeded 16 MiB and could not continue.
- A request over the limit is answered with HTTP 413 `request_too_large` in Anthropic's error shape instead of a thrown error. Magpie turned that error into a 502 and retried it five times, re-uploading the whole request each time; the client now gets one clear answer and can compact the conversation.

## 0.2.13 — exact-request tool replay; usage limits answered as 429 (2026-10-22)

- A repeated tool-result delivery whose reply was already delivered is answered from that reply only when the whole request matches: account, model, system prompt, tools and their schemas, messages, tool_choice, thinking/effort, output schema, max_tokens, temperature, top_p and stop sequences. v0.2.12 compared the messages alone, so the same history under another system prompt, tool set or settings could get the old answer.
- Client metadata is not part of the match, and Magpie's own added web-search tool is excluded, so true retries are still replayed without starting another native run.
- A native turn that ends in a Claude Code StopFailure rate_limit (an exhausted 5-hour or weekly allowance) is now answered with HTTP 429 instead of a generic 502, so clients wait rather than retry at once. The wrapper's unverified diagnostic and its terminal pane tail are still never forwarded.
- Install instructions use `github:Guuuu233/claude-tui-boost` without a `#tag`, so Magpie offers new releases as updates; main is kept at the latest release.

## 0.2.12 — lightweight TUI and native cache-aware resume (2026-10-22)

- Bounded five-minute parked native tool wait with late-result resume from the original native transcript when available, avoiding unnecessary memory retention.
- Fixed reusable stateless working directories to improve context cache reuse and prevent abandoned per-request Claude projects.
- Canonical structured-history recovery, main-turn single-run exclusivity, signed stateless auxiliary routing, HTTP 429 for usage limits, cancelled stateless-run cleanup, MCP readiness barrier and tool-result safety checks.
- GTT Canary acceptance: late tool callback resumes with original native cache and stateless requests reuse prefix cache; CI checks all compiled artifacts and signed host contracts.
- Machine-local cleanup of obsolete project directories is deliberately excluded from the installable package.


## 0.2.11 — retain expanded MCP context across live handoffs (2026-10-21)

- After an exact-ID tool continuation successfully adds MCP tools, advance the live run's context snapshot to the accepted tool set so later handoffs in the same turn remain valid.
- Preserve owner/model, existing tool definitions, result ownership, native-process and no-replay checks.
- Add a regression for the second handoff after dynamic tool growth.

## 0.2.10 — live handoff representation compatibility (2026-10-21)

- Accept tool ordering, equivalent JSON formatting and ignored billing metadata during verified live handoffs.
- Compare Safeguards structurally, retaining effective policy changes and execution ownership checks.
- Include private boolean context/effort diagnostics and all v0.2.9 fixes.

## 0.2.9 — recovery and live MCP handoff fixes (2026-10-21)

- Include the GTT orphan read-only recovery baseline and NTT canonical recovery, strict Desktop reminder compatibility, exact live additive tool handoffs, MCP startup readiness and native API error propagation.
- Preserve checkpoint integrity, ownership/model/schema checks and all v0.2.8 fixes; add privacy-safe rejection diagnostics and regression coverage.
- Publish all platform executables and a complete installable archive; retain the documented original-session and Rewind acceptance limits.

## 0.2.8 — stable package release (2026-10-18)

- Promote the reviewed v0.2.8-rc.3 behavior to a non-prerelease installable package after merging PR #6; preserve the compiled Go Runtime and MCP Helper.
- Include the checkpoint integrity, safe Desktop continuation and tmux auto-compaction improvements developed across rc.1–rc.3, plus existing plugin icon assets.
- Keep documented limitations: real 350–500K-token Desktop recovery, abnormal termination during tool execution and the complete 80-minute MCP wait are not guaranteed by this release. Preserve fail-closed behavior for uncertain tool results.


## 0.2.8-rc.3 — checkpoint lookup and launch barriers (2026-10-18)

- Use bounded strict checkpoint reads at every production lookup; report damage separately from an absent conversation even after a successful ingress preflight.
- Keep canonical native continuity when Desktop compacts the first user message while the Runtime is still running; a verified checkpoint/reply anchor takes precedence over the auxiliary-thread prefix heuristic.
- Abort native resume before child start when its dirty checkpoint cannot be saved or has disappeared; return a recovery-required HTTP 409 instead of a misleading transport 502.
- Sync checkpoint contents and the parent directory, preserve the previous file if replacement fails, and reject updates that would exceed the reader's size limit.
- Cover original companion/error retries with no new user content: keep refusing an empty suffix rather than re-executing the old turn.

## 0.2.8-rc.2 — isolated recovery candidate (2026-10-18)

- Recognize a narrow set of persisted-resume 502 failures (`suffix_rejected` included) when and only when paired with a tool-free Desktop-generated continuation after the saved assistant checkpoint.
- Reject discarding a purported continuation containing tool results, or a purported transport error containing native tool calls; reject arbitrary assistant/error lookalikes.
- Regression-test long compacted histories, repeated failure artifacts and reply-anchor continuity without replaying previous tools.
- Require checkpoint/unique-reply-anchor verification before treating a Desktop-generated continuation as authorization for native `--resume`; fail closed on unrelated history, ambiguous anchors, old tools or uncommitted user requests.
- Add a deterministic 120-turn checkpoint replay crossing four compacted-history rewrites and seven synthetic 502 transport artifacts. This is not a real model workload.
- Fail closed if a persisted interactive checkpoint file exists but is invalid, unreadable, symlinked, world-readable or incompatible; never reinterpret a broken store as a new native conversation.
- Validate on-disk checkpoint state again **under the write lock** before any terminal checkpoint, dirty marker or first-tool anchor is saved. An invalid, incomplete or oversized store can no longer be silently replaced even if corruption happens after request preflight.
- Emit privacy-bounded structural restore diagnostics only on refusal; distinguish missing or repeated reply anchors, intervening assistant messages and stale tool results without logging message contents, IDs, arguments or hashes. Avoid rehashing the full history on errors to limit extra memory pressure.
- Make the source/binary verification script use the same reproducible Go build flags as CI. No automatic promotion, no modification to existing native session checkpoints.


## 0.2.7 — non-prerelease release (2026-10-17)

- Promote the verified v0.2.7-rc.4 payload to v0.2.7, without changing the shipped Go Runtime, MCP Helper or wrapper behavior.
- Update bilingual landing pages and include both README languages and the technical reference in the installable archive.
- Preserve the experimental/unofficial designation and documented real-Desktop long-session, recovery and platform-test limits.

## 0.2.7-rc series — bundled reliability changes

- Bundle the callback-disconnect fencing fix in the **plugin's own** Go Runtime: late or repeated client cancellation no longer detaches a newer client stream; preserve existing 90-minute interactive tool wait and never replay an external tool.
- Default to native Claude Code `/usage`, with direct OAuth usage an explicit opt-in and isolated caches.
- Ship the `magpie-tui-doctor` read-only deployment checker as part of the plugin package, catching duplicate adapters, stale runtime ports, incorrect file ownership and permissions, and symlinks.
- Build all platform binaries from the plugin's included Runtime source and validate the `SHA256SUMS` manifest during `npm pack`.
- Keep Go builds byte-reproducible across the commit/tag boundary with `-trimpath -buildvcs=false`; CI rebuilds and `cmp`s all eight macOS/Linux binary variants against those shipped in the repo.
- Include an independent, signed loopback end-to-end test using the packaged Runtime and fake Claude (never a real login), enforced in branch/PR CI.
- Add Race-checked fault injection for delayed/repeated cancellation versus new MCP handoff and process completion; run the existing native hard-kill, parallel-tool, auto-recovery and compaction tests together three times in PR CI. All use synthetic tools only.
- Align the ephemeral native MCP server's timeout with the existing 90-minute parked callback lifetime: 80 minutes for a tool invocation, leaving a ten-minute buffer for native resolution and cleanup, rather than allowing an inner 30-minute timeout to orphan an otherwise live client tool result.
- Verify the already-present `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS=0` protection in the vendored Wrapper's actual tmux launch command. Claude Code v2.1.212+ otherwise backgrounds long MCP calls after two minutes, changing the synchronous callback protocol. This is a guard against future Wrapper regression, not a second Go-level override.
- Test a complete signed plugin-to-Runtime MCP round trip with fake Claude: tool_use → native callback registration → matching tool_result → resumed response on the same run. Reject wrong tool IDs and replayed results; no real tools or accounts.
- Harden manual releases: require `main` and an exact `package.json` version tag, never push generated binaries back to `main`, recheck source-to-binary reproducibility and offline integrations, and publish a complete npm `.tgz` plus its digest alongside the Runtime/Helper assets. Publishing still requires a separate manual workflow invocation.
- Supervised external Runtime port discovery: optional `runtimePortFile` reads a private owner-only loopback port file for each signed request. A systemd restart can change the port without leaving Magpie's plugin stranded at the old URL. Invalid, symlinked or publicly accessible files fail closed; the existing endpoint/path/session signing contract remains unchanged.
- Make the **outer client the sole automatic compaction authority** for authenticated, persisted interactive sessions: the plugin-owned Claude Code child receives `DISABLE_AUTO_COMPACT=1`, while standalone one-shot invocations retain native compaction. Explicit Desktop `/compact` still runs as a separate tool-free summarization helper. This prevents an independent native compaction from silently diverging from Desktop's visible summary; the native session still stores tool callback state and safely refuses unmatched historical continuations.
- Add host-compatibility checks for Magpie v0.1.1268, and document that same-provider hook collisions cannot be eliminated solely within a third-party plugin.

## 0.2.6 — accurate Claude quota windows

- Read the selected Claude profile's OAuth access token and request its quota windows from Anthropic's official host so Magpie can show current 5-hour and 7-day utilization.
- Keep a successful result in process memory for 60 seconds and let Magpie retain its own cache behavior; never cache failures as valid quota data.
- Send no prompts, transcripts, or refresh tokens. Do not log or return access tokens, and do not refresh OAuth credentials. Preserve the local CLI `/usage` fallback for profiles whose credentials are stored outside `.credentials.json`.
- Document that the OAuth usage route is not publicly documented and may change or rate-limit requests.

## 0.2.5 — Claude quota cards

- Add Magpie's plugin usage hook so Claude TUI accounts appear in the quota panel and refresh from the local Claude Code `/usage` command.
- Read managed accounts from their own configured Claude profile. The explicit runtime mode uses `claudeConfigDir`, `CLAUDE_CONFIG_DIR`, or `~/.claude` in that order.
- Do not call Anthropic's quota endpoint directly or pass API/OAuth token environment variables to the usage subprocess; report missing CLI, sign-in, and unreadable quota errors instead of fabricated zero usage.

## 0.2.4 — safe Claude Desktop compaction

- Route Claude Code's dedicated Desktop `/compact` request through an isolated, tool-free summary turn, preserving user/assistant turns and structured historical tool results and images; include the system prompt as labelled archival context.
- Seed a separate native Claude CLI session for the summary; do not treat completed historical tool calls as pending work or overwrite the original conversation checkpoint.
- Document the additional local Claude session transcript and the existing Claude Code account path used to summarize it.

## 0.2.3 — historical-message continuity and bounded recovery

- Preserve a live MCP callback across exact, generated token-budget reminder removal from a historical user message; retain strict comparison of user instructions, tool identities, arguments, image payloads and non-budget reminders.
- Add opt-in `MAGPIE_CLAUDE_AUTO_READONLY_HISTORY_DRIFT=1`: only a verified exact live tool ID and same owner/model/safeguards plus an existing Dirty checkpoint and canonical thread permit **tool-free** fallback after history drift. It cannot replay or recover a dead callback.
- Pass the sixth boolean through both managed runtime launch stages (off by default); add regression, race, supervisor-environment and Linux isolated checks.
- Expand English/Chinese README and recovery documentation; publish all four supported Runtime builds with SHA-256 checksums.

## 0.2.2 — managed settings and host compatibility

- Carry five explicit boolean recovery flags through both managed startup boundaries; leave them opt-in. Remove arbitrary supervisor environment forwarding and do not inherit private legacy migration credentials.
- Match unsigned-in model placeholders to the automatic setup's sonnet/opus/haiku aliases; preserve custom models and forward the host's explicit options through the installed entry.
- Include recovery/changelog/host compatibility docs in the package; remove stale Windows launcher and old archive instructions.
- Exercise the actual public entry against real Magpie host code, covering requests, streamed replies, tool-result continuation, account scope, identity refusal and cancellation. Add daily verified/latest-release/main checks and require the verified host tests in release CI.


## 0.2.1 — resilient SSH login

- Run the headless login phase in a private tmux/PTY, with detached cleanup and resumable status after SSH disconnect. Reconnecting never starts a duplicate login.
- Emit restricted official authorization URLs and structured phases; support stdin-only authorization-code submission, attach and cancellation. Never forward localhost callbacks as login URLs.
- Reject code replay, expired sessions and foreign tmux owners; distinguish authenticated Claude from a connected Magpie runtime. Surface crashed helpers as failed sign-ins.
- Add real-private-tmux tests with fake Claude and an AI remote-setup guide; keep current local connection and stored accounts compatible.

## 0.2.0 — automatic first connection

- Add automatic dependency preparation, dedicated profile creation and official interactive Claude subscription login, followed by exact-profile login verification and runtime readiness checking.
- Open a native setup terminal; prepare Homebrew/tmux on macOS or tmux through supported Linux package managers. Preserve interactive OS permission prompts and provide a headless command fallback.
- Keep existing-profile sign-in and stored accounts compatible. Use official CLI model aliases without claiming account entitlement discovery.
- Add hermetic setup, cancellation and actual packaged-runtime tests; retain operator-controlled real OAuth verification.

## 0.1.2 — native TUI tool-wait timeout fix

- Fix a native interactive TUI bug that mistakenly applied the five-minute one-shot tool-result wait limit to long client `Bash`/`Write` calls. In affected turns, the callback was destroyed after five minutes and Desktop retries returned HTTP 409.
- Use a bounded 90-minute interactive tool wait and a 12-hour active native watchdog, matching the wrapper process cap; preserve the five-minute timeout for ordinary one-shot calls.
- Does not retroactively recover terminated tool callbacks; always verify previous tool side effects before continuing.

### Guarded native recovery and one-shot legacy migration

- Extend the native wrapper lifetime cap and MCP handoff safety; record checksummed tool evidence and guard interrupted native sessions against unsafe replay.
- Add opt-in native session file leases, detached tmux owner checks, first-turn dirty anchors and bounded, **tool-free** reconstruction after verified crashes. These options remain disabled by default.
- Add explicit, certificate-bound, one-shot read-only migration for older interrupted Desktop conversations. The original tool call is **never** replayed; operators must independently verify the original transcript and side effects before enabling this path.
- Include automated hard-kill, tmux and recovery regression tests. This release does not promise exactly-once execution or production-safe migration of arbitrary legacy sessions.

## 0.1.1 — long-running MCP tools

- Raise the configured timeout **only for the generated `magpie` MCP server** to 1,800,000 ms (30 minutes); preserve other MCP servers and global Claude Code settings.
- Add a focused test for the generated MCP configuration and helper arguments.
- Responds to native Claude Code terminating a `Bash` MCP call at its former 300-second limit, which subsequently left Desktop awaiting an orphan tool result and returning HTTP 409.
- Long tasks can still be interrupted by Desktop cancellation, lost connectivity or other limits; a previously interrupted tool must not be blindly replayed.

## 0.1.0 — initial independent publication

- Source-only ownership and installation metadata moved from the declined community PR to an independently maintained repository.
- Local loopback runtime / MCP helper binary artifacts rebuilt from matching included Go sources for macOS and Linux (arm64 and amd64), with SHA-256 manifests and a binary-parity script.
- Known limitations: experimental third-party subscription bridge; automatic TUI trust and hook settings; native Windows unsupported; historical session changes can still cause HTTP 409.
- Existing production VPS installations are not modified by publishing this repository.
