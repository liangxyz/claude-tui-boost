# v0.2.20-fork.5: Reliable retries and streaming replies

Update `github:liangxyz/claude-tui-boost` in Magpie when active turns have finished. Confirm package version `0.2.20-fork.5` and restart the plugin hosts together so the bundled Runtime and wrapper are updated as a unit.

- Matching tool-result retries recheck the completed reply after waiting for the conversation. At capacity, adding a conversation now evicts only the oldest completion; refreshing an existing entry keeps the others.
- Ordinary streamed answers are marked delivered after the final SSE frame is written and flushed. Tool handoffs stay ready for immediate continuation.
- Before streaming starts, quota failures use HTTP 429. Once a keepalive has committed HTTP 200, clients should check the SSE `error` event for the rate-limit status.
- Repeated page reads reuse the validated page count for the same PDF within a run. Poppler is still required for PDF attachments.
- Windows hosts use the WSL distribution’s drive mappings. The dependency checker resolves `zod` from the wrapper, including installations with a shared parent `node_modules`.

Linux and macOS Runtime and MCP Helper binaries are included for amd64 and arm64. Windows uses the Linux binaries inside WSL2. Native macOS, arm64 and Windows/WSL2 execution and live Claude account switching require separate platform verification.

## Previous fork version

# v0.2.20-fork.4: Read original PDF attachments

Attach a PDF in Magpie and ask about a specific page. The Runtime keeps the original bytes for the current run; its private reader returns the page count, text from one page, or a rendered page image for scans, tables and charts. Pages are numbered from 1. When using the Messages API for a follow-up question, keep the original attachment in the conversation history.

**Setup:** Install Poppler where the Runtime runs: `sudo apt-get install poppler-utils` on Debian/Ubuntu (inside the distribution for WSL), or `brew install poppler` on macOS. A text-only request needs no Poppler. Update `github:liangxyz/claude-tui-boost` in Magpie at an idle point and confirm package version `0.2.20-fork.4`.

**Input errors:** Unsupported attachments and explicit tool choices naming a missing tool now return a client error before model startup, for both streamed and ordinary requests.

**Verification:** A two-page fixture went through the bundled MCP helper and the Runtime reader. Page 1 returned its unique text; image mode returned page 2 as a PNG with its three colored bars intact. An unrelated run and a closed run could not read the document. This verifies the reader path; a live Claude answer after uploading through the Magpie web UI was not part of the local check.

## Previous fork version

# v0.2.20-fork.3 — request guards, Runtime lifecycle and WSL launch fixes

Install or update `github:liangxyz/claude-tui-boost` and confirm package version `0.2.20-fork.3`. This release changes the Go Runtime and the managed JavaScript, and ships all eight Linux/macOS, amd64/arm64 Runtime and MCP Helper executables rebuilt from this source with Go 1.27.2.

## Changes

### Request handling (Go Runtime)

- One shared preparation step runs before requests split into the lite and inner paths: request parsing, outbound credential interception, request-shape validation, safeguards beta resolution and explicit read-only recovery detection. Ordinary first turns and history rebuilds now pass the same credential check as live continuations.
- Explicit read-only recovery qualifies with a matching dirty checkpoint for the conversation and model, the same condition as earlier releases. A qualifying request claims the conversation, removes business tools and takes over the parked run on both paths. Other requests ending in the marker text follow the ordinary route with their tools; a checkpoint read error returns HTTP 409.
- The safeguards beta is resolved before continuation matching, so a tool continuation that carries safeguards resumes its waiting native run.
- Live tool-result matching uses the authenticated account and originating outer conversation. Matching a tool ID and historical prefix alone can no longer attach a different conversation to the waiting run. The set of tools considered for continuation follows the same `tool_choice` rules as tool exposure at startup.
- The bridge reports the validated status of a final Claude Code API failure, such as `503 No available accounts`. A transient API error stays internal while Claude Code retries; a recovered turn can finish normally. Once a response has started, the SSE error carries the final status. Terminal capture stays in local diagnostics.
- Native terminal results keep their stop reason. A turn cut off by the output or context limit ends with `stop_reason: max_tokens`, and a refusal with `refusal`, including turns that produced only thinking. A cut-off during a tool request returns an error on both streaming and JSON responses.
- A JSON response that ends in a native error, or without a terminal result, returns a protocol error even after partial output. A streaming reply whose event segment closes without a terminal result ends with an SSE `error` event, so a force-stopped turn is reported as failed.

### Runtime lifecycle (Go Runtime and supervisor)

- SIGTERM, SIGINT or stdin EOF starts one bounded shutdown: new `/v1/messages` requests get HTTP 503 with `Retry-After: 1`, all runs are interrupted in parallel within a shared 6-second budget, and `http.Server.Shutdown` gets up to 4 more seconds. The process exits after Shutdown returns. The supervisor allows 15 seconds before a force kill.
- A request that arrives during shutdown gets the 503 before its checkpoint is marked dirty. Interrupting a native child uses a termination handle published at launch. MCP callback publication releases the shared bridge lock while waiting for a busy run, and parked-run pruning skips busy entries on the current pass. Slow tool-journal writes therefore stay outside the shared lock needed for shutdown enumeration.
- The supervisor starts the Runtime with `--exit-on-stdin-eof` and holds its stdin pipe. When the owner exits for any reason, including SIGKILL, the Runtime shuts itself down, and the next attach starts exactly one Runtime for the account.
- The Runtime holds an exclusive lock on `<state-dir>/.runtime.lock` for its lifetime. A second Runtime for the same state directory waits up to 15 seconds for the first to finish, then exits with code 1 and names the held directory.
- On exit the Runtime removes the `port` file it wrote, before releasing the lock. A failed handshake write removes its own `.tmp` file.
- Each SSE write has a 5-second deadline and event delivery has its own cancel signal, so a client that stops reading releases run cleanup. Long waits for tools or model output keep the stream open.
- An MCP callback that reaches an ended run gets HTTP 410 at waiter registration. Private archive reads for ended runs keep their `unavailable` tool result.

### Plugin and supervisor (JavaScript)

- The account signing key travels as the first stdin line (`--managed-key-stdin`) from the plugin to its supervisor and from an attach client to the shared owner. Process arguments carry zero key material. The keyless standalone supervisor mode remains available.
- `.managed-live` is published atomically and retains the `shared-v1` attachment marker. New shared owners also declare the Runtime's stdin-EOF and directory-lock capability. A stale legacy shared claim with an ambiguous boot boundary is left intact for operator review.
- Managed installs prefer the packaged platform Runtime. A source checkout may use its local build when the platform binary is absent. Startup errors identify the selected Runtime and suggest reinstalling the complete package or rebuilding from the same source version.
- When an attach client exits, the plugin clears that account's Runtime and loader cache entries. If `fetch` or an SSE body read fails first, the plugin waits briefly for the disconnect reason while honoring caller cancellation. The next request can attach to a fresh Runtime; the failed request is sent only once.
- Windows/WSL launch sets one Linux-native `PATH`, `HOME` and `TMPDIR` from the distribution login shell, and forwards all seven `MAGPIE_CLAUDE_*` boolean switches through the same allow-list as Linux and macOS. Runtime private state, key and staged executables live under the distribution user's `~/.cache/magpie-claude-tui`; the ready descriptor stays at its Windows-visible location.
- `magpie-tui-doctor` recognises `github:liangxyz/claude-tui-boost`, upstream `github:Guuuu233/claude-tui-boost` and the legacy `magpie-claude-tui` spec.
- The manual publish workflow reads the release version from `package.json`. In `src/index.mjs`, the hook proof key and the Runtime signing key are named `hookProofKey` and `runtimeKey`.

## Updating

- A fork.3 plugin can attach to a live fork.2 owner through `shared-v1`; that owner keeps its fork.2 behavior. For a complete upgrade, finish active work, update all hosts, and confirm that the old owner and its Runtime have both exited before restarting the hosts. Follow [Recovery](RECOVERY.md#managed-supervisor-claims-and-docker-process-reaping) if a stale legacy claim requires operator action.
- Windows/WSL state moves from `.cache/magpie-claude-tui` under the Windows home (seen as `/mnt/c/...` inside WSL) to `~/.cache/magpie-claude-tui` inside the distribution. With default WSL settings the fork.2 managed launch rarely reached a working Runtime, because the Windows `PATH` replaced the Linux one and DrvFS permissions made the Runtime reject the key file. The old directory can be deleted; a conversation with state there is rebuilt from history.

## Known limits

- If shutdown begins while a resumed turn's checkpoint is being marked dirty, the start is still refused and that conversation is rebuilt from history on the next start.
- When the wrapper writes its final result while a tool request is still waiting to be handed over, the Runtime publishes the tool turn, as in fork.2.
- The plugin forwards requests without `anthropic-beta`, and both sides use the default safeguards beta.
- Process creation still holds the shared bridge lock until the termination handle is published. A slow process start can delay shutdown enumeration and exhaust the run-interrupt budget before existing runs receive a signal. Claude Code or wrapper failures that carry neither a structured status nor a transferable reason can still surface as a generic error.

## Verification evidence

- Go 1.27.2: `go vet -p 2 ./...` and four selected Runtime error-path tests with `-race` passed on the review candidate. Before the review repairs, the cancellation test passed 20 consecutive runs with `-race` after process isolation. The full final-candidate Go and fault-injection suites remain pending.
- Bun 1.4.2 passed all five existing native API error tests on the review candidate. Offline checks covered retry recovery, a terminal 503 with an empty body, writing the terminal result before exit, packaged Runtime selection, and midstream disconnect handling with cancellation. The full set of 85 Bun tests passed on the earlier candidate before the review repairs.
- All eight platform-specific executables were rebuilt using Go 1.27.2 with `CGO_ENABLED=0 -trimpath -buildvcs=false`. `node scripts/verify-package-assets.mjs` passed for all nine executable assets.
- The rebuilt `magpie-tui-runtime.linux-amd64` served `/v1/health` and exited 0 on both SIGTERM and stdin EOF, removing its `port` file in each case. An earlier candidate also passed the separate state-directory contention, shared-owner disconnect and owner-SIGKILL scenarios.
- Real WSL/DrvFS, native macOS and arm64 execution, and authenticated Claude inference remain target-environment checks; the WSL launch environment was exercised through the existing simulation cases and a local `/bin/sh` mapping scenario.

## Previous fork version

# v0.2.20-fork.2 — shared managed Runtime across plugin hosts

Install or update `github:liangxyz/claude-tui-boost` and confirm package version `0.2.20-fork.2`. This managed-JavaScript lifecycle release reuses the eight Linux/macOS, amd64/arm64 Runtime and MCP Helper executables from `0.2.20-fork.1`; Go source and executable builds retain that version's evidence.

## Changes

- Each plugin host holds its own authenticated attach client to one account-owned supervisor and Runtime. Hosts using the same saved account and normalized configuration-directory path can overlap while their conversations retain the Runtime's existing session isolation.
- The canonical owner runs in its own Unix session with stdin, stdout and stderr detached from the creating host. Retiring a host releases its connection, while the Runtime serves remaining authenticated hosts. The final authenticated disconnect starts bounded cleanup; an unauthenticated socket supplies zero lifetime references.
- Startup-only coordination serializes state ownership initialization and the complete stale-claim recovery decision. It uses the existing parent's BigInt device/inode metadata, while private DrvFS discovery is specific to the established state directory. Live or ambiguous claims, foreign state, symlinks and account/configuration mismatches retain their protections.
- IPC consumes complete frames while retaining partial data, preserving the fixed Runtime lifecycle error when `ready` and `error` arrive together or across chunks. Original state-path checks remain in force.

## Verification evidence

- Both final JavaScript syntax checks exited 0. Thirteen selected existing cases passed: two supervisor cases, five first-connect cases and six Windows/WSL simulation cases. Test files stayed unchanged; excluded cases and the full business suite were outside this run.
- The recorded Node two-host lifecycle scenario passed individually, covering one Runtime, concurrent synthetic sessions, normal first-host retirement and last-client cleanup. The final ordinary-ESM Bun command passed all five remaining scenarios and exited 0. It covered stale-claim dual cold starts after a confirmed terminated synthetic choosing participant, whole-session SIGKILL of the first host, protection refusals, Runtime error propagation and cleanup. The surviving host's in-flight request returned HTTP 200 from the same Runtime PID after that SIGKILL; the owner's three standard streams pointed to `/dev/null`.
- Final helper and frame checks exited 0. They covered BigInt directory metadata, a shared parent startup domain, distinct sibling-state lookup roots, directory-generation observations, metadata failures, and coalesced/fragmented `ready` plus `error` frames. Independent static review supports the concurrent ordering argument; individual executions establish their observed interleavings.
- Identity derivation was replaced with fixed synthetic values, and the Runtime was a local HTTP fixture. Real saved-account authentication, production identity operations, Go signing and native Claude inference were outside execution coverage. Native macOS, WSL/DrvFS and special-filesystem identity/alias behavior still need target-environment evidence; the six WSL simulation cases are a separate layer.

Publication uses a tagged-source archive and the GitHub Release API. The release commit carries `[skip ci]`; GitHub Actions publishing and host-compatibility workflows retain their existing definitions and were outside this publication.

## Updating and operational scope

For the first upgrade from a supervisor without shared attachment, let active requests finish and retire the previous host at an idle boundary before starting the shared path. Preserve its claim, account directory, Claude profile and conversation state. Update `src/managed-runtime.mjs` and `scripts/managed-runtime-supervisor.mjs` together; the existing Runtime binary remains usable, and a complete plugin installation carries both JavaScript files with the reused platform executables.

Use the same normalized configuration-directory spelling across hosts, including on case-insensitive volumes. Physical startup coordination protects claim handling; attachment continues to require the original state-path match. During authenticated leases the shared owner keeps one Runtime endpoint and launch environment. Apply changed Runtime environment or executable settings to the next owner after all host clients release their connections at an idle boundary. An owner failure is explicit; automatic restart, cache recovery, endpoint migration and cross-alias attachment are separate work. Normal per-conversation busy responses and native-session/tool safety boundaries remain unchanged.

This release publishes installable files; service rollout remains an operator action at an idle boundary. Existing opt-in history import and recovery settings retain their defaults and scope.

## Previous fork version

# v0.2.20-fork.1 — paginated history import and native-turn cleanup

Install or update `github:liangxyz/claude-tui-boost` and confirm package version `0.2.20-fork.1`. Keep `MAGPIE_CLAUDE_HISTORY_IMPORT=1` in the Magpie service environment. The release supplies rebuilt Runtime and MCP Helper executables for Linux/macOS, amd64/arm64.

## Changes

- Large imported inputs use a short first user prompt plus the run-private `magpie_read_import_archive` MCP reader. Exact UTF-8 pages retain original roles, tool records, current instructions and image references. Inputs within the 512 KiB paste budget keep their existing inline representation.
- Private archive reads stay inside the native run, alongside the existing image reader. The original client history and business tool handoff retain their existing roles. Ordinary rebuilds, late tool-result rebuilding and independent compaction share this import path. Oversized first and resumed current inputs use the same reader while verified resumes retain their native session identity. Explicit tool-free recovery keeps its zero-tool contract.
- Native child completion and output draining are coordinated so an exited wrapper with inherited output handles can finish cleanup. Cancellation while retiring an idle/parked run stops waiting promptly while native ownership remains protected until the child is reaped.
- Normal active turns still serialize by conversation. A genuine overlapping request may receive HTTP 503 with `Retry-After: 5`; the change targets delayed cleanup, while preserving live tools and late output.

## Verification evidence

- The two targeted 503 cases reproduced before the lifecycle repair and passed afterward. The focused suite recorded 142 passing cases/subcases and one existing private-capture skip; the bridge suite recorded 474 passing cases/subcases and the same skip. Additional inherited-stdin cleanup completed under the existing bounded wait.
- Real Claude Code 2.1.325, the new Go MCP Helper and an isolated local synthetic API carried all 69 pages of a 562,842-byte archive into the subsequent model request. The first request contained only a user message, and the wrapper emitted a successful terminal result and exited 0. The mock drove the tool reads; this proves native transport and completion rather than autonomous model comprehension or live-provider admission.
- Go regression coverage separately exercises the production archive owner, UTF-8 reconstruction, first/resumed inputs, late tool results, compaction, private tool isolation and expired archives. The final tool-free recovery correction passed 31 affected cases/subcases with zero failures/skips; its four Runtime targets were rebuilt afterward, while the four unchanged Helpers retain their preceding build evidence. The native synthetic callback experiment and the production Go checks are distinct layers of evidence.

## Operational scope

Paged delivery preserves available source text and asks Claude to read it before acting. Actual reading and understanding remain model behavior; additional tool calls and model rounds add latency and usage. The 32 MiB HTTP body limit, model context window and URL-only image constraints remain. Archives belong to a single native run; delivered pages enter its normal transcript, and a new run follows the existing continuation/rebuild rules.

Update at an idle boundary and preserve your profile, service environment and persistent directories. Package inventory remains `package-assets.json` under the fork's structural/platform verification contract. Linux amd64 receives native execution checks; cross-built macOS/arm64 artifacts require acceptance in their target environments. Provider-specific relay admission remains a live-environment check.

## Previous fork version

# v0.2.19-fork.1 — bundled Runtime delivery and supervisor recovery

Install this fork through `github:liangxyz/claude-tui-boost`. The package version is `0.2.19-fork.1` and its platform Runtime/MCP Helper files are rebuilt from the fork source with Go 1.27.2.

- Historical reconstruction can import the complete supplied conversation as labelled user context in a fresh native session. Set `MAGPIE_CLAUDE_HISTORY_IMPORT=1` in the Magpie service environment; verified native continuations retain their existing path.
- Imported prompts retain historical tool records and use the private reader for inline images. A complete prompt exceeding the 512 KiB UTF-8 TUI budget returns HTTP 413. URL-only images require inline content.
- Linux zombie/dead supervisor states are recognized as exited so existing stale-claim recovery can proceed. Live and ambiguous process states remain protected. Docker deployments can enable an init process to reap orphaned children.
- The fork packaging contract uses `package-assets.json` to describe versions, executable targets, architecture and byte counts. Packing validates inventory and executable structure. Content digests are outside this fork's contract.

Update at an idle boundary while preserving the Claude profile and existing persistent directories. A previously hand-built generic `bin/magpie-tui-runtime` has priority over a platform executable; verify the installed package and effective process path after an update. Cross-compilation alone establishes build coverage for macOS/arm64, while native acceptance on those targets and provider-specific relay behavior remain separate checks.

## Upstream release history

# v0.2.18 — verify lite restore prefix and preserve replacement `liveOuter` ownership (#27, #28)

Thanks to @AlgernonYin for root-cause analysis, minimal patches and deterministic regression tests across [#27](https://github.com/Guuuu233/claude-tui-boost/issues/27) and [#28](https://github.com/Guuuu233/claude-tui-boost/issues/28):

- **Verify conversation prefix on lite cold-start restore (#27):** `startLite` now resumes a saved native session only when the checkpoint's conversation hash (`ConvKey`) verifies against the request (`interactiveRestoreExact`, or `interactiveRestoreCompanion` with a verified `ConvKey` prefix). If a client edits or replaces earlier messages while keeping the last assistant reply (matching only `interactiveRestoreReplyAnchor`), the Runtime now rebuilds the native session from the request via `liteSeed` instead of resuming the stale native prefix.
- **Keep replacement `liveOuter` ownership on late `removeRun` (#28):** `subscriptionBridge.removeRun` now deletes `b.liveOuter[key]` only when `b.liveOuter[key] == run`, matching the existing ownership check on `b.idle` so a finishing run cannot erase a replacement run that already acquired the outer-conversation slot.

Verification: 85/85 Bun tests, Node supervisor tests, full Go test/vet suite including `TestLiteAnchorOnlyRestoreRebuildsFromTheRequest` and `TestRemoveRunKeepsReplacementLiveOuter`, and byte-identical rebuilds of all eight Runtime/Helper binaries verified by `scripts/verify-source-binaries.sh`.

## Previous release

# v0.2.17 — prompt-cache breakpoint on rebuilt sessions, reboot lock recovery, and nologin tmux fix (#21, #22, #23)

Thanks to @AlgernonYin for detailed production diagnostics, root-cause analysis and patches across [#21](https://github.com/Guuuu233/claude-tui-boost/issues/21), [#22](https://github.com/Guuuu233/claude-tui-boost/issues/22) and [#23](https://github.com/Guuuu233/claude-tui-boost/issues/23):

- **Rebuilt session prompt-cache breakpoint (#23):** When the Runtime rebuilds a native session from the request (`liteSeed` → `writeClaudeTranscript`, e.g. stateless clients or rewritten histories), it now marks one content block with `cache_control: {type: "ephemeral", ttl: "1h"}` on the last eligible client block (stepping at most 18 positions past a remembered mark to stay within Anthropic's 20-block lookback). This prevents every rebuild from re-writing the entire conversation to the 1-hour cache. Automatically stops marking if upstream ever rejects `cache_control` count; `MAGPIE_CLAUDE_REBUILD_CACHE_MARK=0` disables it.
- **Release superseded stateless parked runs (#23):** A stateless run parked on tool calls whose results arrive in a rewritten request that triggers a rebuild is now aborted immediately in the background instead of lingering for the 5-minute park window.
- **Recover stale `.managed-live` lock after reboot (#22):** `scripts/managed-runtime-supervisor.mjs` now checks whether an existing `.managed-live` claim belongs to a dead PID (`ESRCH`) or a previous Linux `boot_id`, reclaiming proven-dead locks after an unclean host reboot while continuing to refuse live concurrent supervisors.
- **Service accounts with `/usr/sbin/nologin` (#21):** `vendor/claude-bridge-magpie` now invokes `tmux new-session` with explicit `"/bin/sh", "-c", launchCommand` arguments so `tmux` takes its `execvp()` path instead of invoking the user's passwd login shell.

Verification: 85/85 Bun tests, full Go test/vet suite including 13 new cache-mark and stateless-supersede tests, supervisor stale-claim recovery test, and byte-identical rebuilds of all eight Runtime/Helper binaries verified by `scripts/verify-source-binaries.sh`.

## Previous release

# v0.2.16 — allow `win32` in `package.json#os` and synchronize documentation

- **`package.json#os` includes `win32`:** `v0.2.15` added the Windows (WSL2) runtime bridge, but `package.json` still listed `"os": ["darwin", "linux"]`, which can cause npm/Bun on Windows to reject installation with `EBADPLATFORM`. `win32` is now included alongside `darwin` and `linux`.
- **Documentation synchronized across all guides:** Updated `TECHNICAL_REFERENCE.md`, `FIRST_CONNECT.md`, `COMPATIBILITY.md`, `HOST_COMPATIBILITY.md`, `README.md` and `README.zh-CN.md` to cover the Windows (WSL2) automatic bridge and the `v0.2.14` 32 MiB / HTTP 413 behavior.
- All eight prebuilt binaries in `bin/` are unchanged from `v0.2.14`/`v0.2.15`.

## Previous release

# v0.2.15 — Windows (WSL2) automatic bridge support

When Magpie runs on native Windows (`win32`), the plugin's managed mode now bridges into the machine's default WSL2 Linux distribution through `wsl.exe` instead of refusing to load:

- **Automatic sign-in and terminal launch:** Opens Windows Terminal (`wt.exe`) or falls back to `cmd.exe /c start "" wsl.exe` to prepare `tmux` and run official `claude auth login --claudeai` inside WSL2.
- **Supervised WSL2 Runtime over loopback:** Translates Windows paths (`C:\...` → `/mnt/c/...`), stages the bundled Linux Runtime/Helper binaries and 0600 runtime state onto the WSL2 native filesystem (`~/.cache/magpie-claude-tui`) so DrvFs mount permissions never trip POSIX `0600`/`0700` checks, and connects back to Windows Magpie over `127.0.0.1:<port>`.
- **Quota readings:** Runs `claude -p /usage` inside WSL2 against the account's dedicated profile directory.
- No Go Runtime changes; all eight (8) prebuilt binaries in `bin/` are unchanged from `v0.2.14`.

Verification: full JS/Bun test suite including new `test/wsl-bridge.test.mjs` covering Windows path translation, WSL2 dependency probing, `wt.exe`/`cmd.exe` terminal launch, WSL2 first-connect onboarding, managed runtime handshake with non-0600 Windows file modes, and WSL2 `/usage` execution; full Go test suite and byte-identical binary verification.

## Previous release

# v0.2.14 — 32 MiB requests, and oversized requests answered as 413

A Claude Desktop conversation that had read 77 screenshots since its last compaction carried 15.4 MiB of base64 images and exceeded the plugin's 16 MiB request limit. The plugin threw an error, which Magpie reported as HTTP 502 and retried five times, re-uploading the whole request each time (about four minutes per user turn), and the conversation could not continue.

- The plugin and the Runtime's signed messages endpoint now accept requests up to 32 MiB, Anthropic's own request ceiling. Magpie itself already passes requests of this size.
- A larger request is answered with HTTP 413 and an Anthropic `request_too_large` error ("compact the conversation or remove images") instead of a thrown error, so it is not retried and the client can act on it. Nothing is sent to the Runtime for it.
- The Runtime answers its own oversized or unreadable request bodies in Anthropic's error shape.
- No other behaviour changes; all v0.2.13 protections remain.

Verification: full Go tests and vet, full plugin tests, new tests for a 20 MiB request reaching the Runtime and for a request over 32 MiB getting 413 in both the plugin and the Runtime (they fail when either change is undone), and byte-identical rebuilds of all eight Runtime/Helper binaries checked by `scripts/verify-source-binaries.sh`. **Release publication by itself does not restart VPS services or upgrade a running process.**

## Previous release

# v0.2.13 — exact-request tool replay, and usage limits answered as 429

v0.2.12 answers a repeated delivery of tool results whose reply was already delivered from that stored reply, without starting another native run. It recognised the repeat by the message history alone, so a request with the same history but a different system prompt, tool set, tool schema, model or generation settings could be answered with a reply meant for another request.

- The stored reply is now keyed by a SHA-256 fingerprint of the whole request as the client sent it: account, model, system prompt, tools, messages, tool_choice, thinking and effort, output schema, max_tokens, temperature, top_p, stop sequences, parallel-tool and priority settings. Any difference starts a normal native run.
- Client metadata (such as Claude Code's user_id) is left out, and the fingerprint is taken before Magpie adds its own web-search tool, so a client's true retries — including concurrent ones — are still replayed with no new native run.
- An exhausted Claude allowance reported by Claude Code as a StopFailure `rate_limit` reached the client as HTTP 502 ("wrapper ended without a complete text answer"): that result carries no HTTP status, and its reason was discarded with the rest of the unverified diagnostic. When the diagnostic's own first line names a usage or rate limit, the reply is now HTTP 429 with a fixed message; nothing of the diagnostic or the terminal pane tail is forwarded, and limit words appearing only in the pane tail do not count.
- Install instructions drop the `#tag`: `magpie plugin add github:Guuuu233/claude-tui-boost` follows the main branch, which is kept at the latest release, so Magpie's Plugins page offers each new release as an update. Installs pinned to `#v0.2.x` never see an update; re-add once without the tag.
- No other behaviour changes; all v0.2.12 protections remain.

Verification: full Go tests and vet, new unit and end-to-end tests for every fingerprint dimension, concurrent retries, searching requests and the StopFailure rate limit (they fail on v0.2.12 and pass here; mutations of the replay fix are caught), and byte-identical rebuilds of all eight Runtime/Helper binaries checked by `scripts/verify-source-binaries.sh`. **Release publication by itself does not restart VPS services or upgrade a running process.**

## Previous release

# v0.2.12 — lightweight sessions, bounded tool parking, and cache-friendly resume

This release promotes the `tui-lite` Runtime and signed Magpie plugin together, including the fixes validated on GTT/NTT production under the same Runtime SHA-256. It builds on all v0.2.11 MCP context and security protections.

- Use the client-provided structured history to reconstruct otherwise unrecoverable conversation turns while keeping signed owner/session routing, live-call tool ownership, a single active native run per canonical conversation, and safeguards. A reconstructed model can still *request* a tool again; this is not a general exactly-once execution guarantee.
- Reject mismatched visible tool-result IDs, protect completed handoffs against duplicate native execution, and handle repeated deliveries without restarting an unsafe tool. Serialize busy main-conversation turns; isolate short auxiliary requests.
- A same-process repeat of an already completed tool result now replays its in-memory completed text answer directly as SSE/JSON, without starting a second native Claude run or emitting a fresh tool call. This is intentionally bounded to the current Runtime process and is not a cross-restart delivery ledger.
- Return native Claude usage limits as HTTP 429 instead of opaque 502, and clean up detached stateless runs on cancellation.
- Hold initial native prompt delivery until the current MCP tool inventory is ready, preventing Claude from hallucinating tool calls when the service has not loaded its tools.
- Reap parked native tool-waiting processes after **five minutes** rather than retaining each for up to 90 minutes; when a legitimate tool result arrives later, resume from that conversation's own native transcript with preserved tool-result structure when safe. The new grace period is a resource policy, not a deadline for client tool execution.
- Reuse a bounded set of working directories for stateless requests and clear their per-turn session artifacts, improving native prefix cache reuse while avoiding accumulating random Claude projects. **This release does not automatically remove existing ~/.claude.json projects or historical sessions**; such cleanup is a separately backed-up operator action.

Verification includes full Go tests and race/vet in CI, packaged-host tests, synthetic signed-MCP/cancellation tests and byte-identical rebuilds of all eight Runtime/Helper platform binaries. On GTT Canary, a live >5-minute tool result resumed after the parked native child was reclaimed; it read 31,180 cached tokens and wrote 6,480 new tokens. Repeated stateless requests showed cache reuse (e.g. 6,286 cache read and 0 cache write in the reported test). These measured outcomes are workload-dependent.

At the time of release preparation the same `12580da` binary build was deployed to GTT and NTT; checkpoint and authentication files stayed on the machines. **Release publication by itself does not restart VPS services, upgrade a running process, or imply all old dirty conversations recover automatically.** Check the final deployed process SHA-256, and never replay ambiguous historical tools.

## Previous release

# v0.2.11 — stable MCP tool growth across successive handoffs

During a live turn, Claude Desktop can add MCP resource tools after the native run has already started. v0.2.10 accepted the first exact-ID handoff and updated the helper's tool set, but retained the earlier context snapshot; a later handoff in the same turn could then return HTTP 409. v0.2.11 advances the stored context only after the expanded tools have been successfully delivered to the existing native run.

The fix preserves tool-result ownership, owner/model validation, the original tool definitions, native-process exclusivity and protection against replaying completed tools. It does not migrate checkpoints or restart a native run.

Validation: the focused Go regression for successive handoffs after dynamic tool growth passes. Release CI performs the packaged-runtime checks and reproducible binary verification.

## Previous release

# v0.2.10 — live MCP handoff compatibility

Includes all v0.2.9 recovery and tool-handoff fixes.

- Continue a verified live tool handoff when only tool-list order, JSON object-key order/whitespace, or the billing header omitted from native instructions has changed.
- Compare Safeguards by JSON content rather than raw formatting; preserve array order and exact numeric values.
- Keep effective system instructions, tool descriptions/definitions, effort, owner/model, history, durable execution records and native-process ownership checks.
- Add boolean-only context and effort difference diagnostics; never log prompts, tool arguments or raw effort values.

Validation: targeted Go race tests passed. The exact Linux artifact passed four real Mac gateway → NTT native Claude/MCP requests and two distinct Mac read-only tool executions, including representation changes during handoff and a new tool on the next turn. The test checkpoint became clean and the original historical dirty checkpoint remained unchanged. Release automation separately verifies package contracts, Go race/vet checks and reproducible platform binaries.

Limits: this is not a claim that the original damaged Desktop session recovered or that the exact field behind the earlier production 409 has been identified. No checkpoint migration, Magpie core upgrade, Science Canary changes or 2 MiB compaction experiment is included.

## Previous release

# v0.2.9 — bounded recovery and reliable live MCP handoffs

This release includes the GTT orphanfix baseline and the complete NTT recovery/handoff fixes, on top of v0.2.8 and main's native input-limit error handling. Machine-local configuration, credentials, recovery certificates and checkpoints remain local.

- Keep already-authorized bounded dirty read-only recovery canonical after Desktop history-prefix changes; retain checkpoint, model and owner checks.
- Recognize only strictly matched Desktop unknown-command reminders around explicit recovery markers, and remove those wrappers from recovery context.
- Accept additive tool declarations during an exact live call-ID handoff while preserving existing schemas, ordering, owner/model, context, effort and replay protection. Do not restart Claude or replay an executed tool.
- Wait for the private MCP tool list before native input, with bounded startup timing and explicit native environment overrides.
- Preserve native API error metadata and input-limit diagnostics; report invalid requests as HTTP 400 rather than successful text or misleading retryable transport errors.
- Add bounded structural rejection diagnostics without prompt bodies or tool arguments. Ship all four Runtime and four MCP Helper platforms with SHA-256 checksums.

Validation: 75 Bun tests, full Go race tests and go vet passed; all eight binaries and the complete installable archive passed integrity checks. The exact Linux artifact was additionally exercised through the real Mac gateway and NTT native Claude/MCP using JSON and SSE: eight successful requests, four actual Mac read-only tool executions, additive tool handoffs and clean new checkpoints. No historical tool was replayed.

Limits: the original damaged Desktop conversation remains unrecovered, Rewind identity/branch continuity remains unverified, and extended long-context/80-minute-idle acceptance is not claimed. This release does not import the separate Science Canary experiments, clear dirty state, weaken recovery admission, or enable the 2 MiB compaction experiment.

## Previous release

# v0.2.8 — Claude Desktop continuity and checkpoint safety

Stable package release of the rc.3 candidate, retaining its underlying Runtime and MCP Helper behavior. The implementation remains unofficial and experimental for complex long-lived Desktop sessions. Limits listed below are still open and are not waived by the stable version label.

 Every production checkpoint lookup now uses the same bounded strict reader as mutations and propagates corruption as an error. A failed dirty-marker write (including a missing checkpoint) prevents the native child from starting. Checkpoint commits sync the temporary file before rename and the containing directory after rename; a failed rename never deletes the previous checkpoint. Updates larger than 16 MiB are rejected before replacement.

Desktop compaction can also change the first user message while the Runtime remembers the old prefix. Previously that prefix mismatch diverted even a valid unique-reply-anchor continuation to an ephemeral helper session. A verified canonical continuation now keeps the original native session and updates the remembered prefix. Unrelated and different-model helper requests retain their isolation.

An unchanged `[Desktop companion, synthetic error]` retry with no new suffix still refuses to resume. The plugin does not infer permission to repeat an earlier tool operation from a client error string. Add a new explicit user continuation only when the saved checkpoint and safe suffix can be verified; uncertain tool outcomes still require reconciliation.

These changes do not provide a cross-process checkpoint transaction, ordinary-turn execution receipts, or a guarantee against storage hardware failure. Real Desktop long-context and extended idle acceptance remain separate gates.

## Previous candidate: v0.2.8-rc.2 — bounded Desktop 502 companion recovery

This is an **isolated candidate, not yet released or production deployed**. It builds on rc.1, without modifying Magpie's core or weakening MCP tool-result replay protection.

The Runtime formerly skipped only the `dirty` form of a Desktop-generated continuation followed by a synthetic 502. `suffix_rejected` and several other recognized persisted-resume failures were left in the suffix as assistant messages, potentially causing the next attempt to return another `suffix_rejected`. The new handling recognizes *only* bounded, text-only `API Error: 502` records paired with the known synthetic Desktop continuation. Any embedded client tool result or native tool call, unrelated assistant message or unverified ordinary user turn still blocks unsafe resume.

The same audit uncovered a companion-resume bypass: the presence of a final Desktop-generated continuation used to take precedence over checkpoint verification. Resume now requires a matching persisted conversation or unique reply anchor, and a suffix containing only the generated continuation plus optional generated token-budget notices. Prior uncommitted user turns, unmatched tool results, unrelated assistant messages and duplicate anchors cannot be discarded to force resume.

Regression evidence also includes a deterministic 120-turn *protocol* replay with repeated historical compaction and synthetic transport errors. It does not substitute for an authenticated 120-turn Claude Desktop run.

Checkpoint persistence has an additional fail-closed integrity gate: a present but corrupted or insecure `claude-interactive-sessions.json` will return a clear HTTP 409 before a new PTY or legacy migration attempt. Previously, invalid data could be silently interpreted as no saved session. Missing state on a genuinely new installation is still supported; do not delete a damaged production store as a "fix" before backing it up and reconciling process ownership.

Follow-up write-path audit: validating only at the HTTP entry point did not protect later checkpoint writes. Internal callbacks previously used a permissive loader and could overwrite a corrupt or insecure store with a single new session after a race or restart. Every production state mutation now reloads and validates the file while holding its in-process store lock, including nested required fields and an upper size bound; damaged bytes remain in place for investigation. This is not a cross-process transactional database or an assurance against host power loss.

For future incidents, rejected persisted resumes also log a bounded, content-free structural diagnostic identifying whether the saved checkpoint and unique assistant reply anchor are visible and whether a stale tool result or intervening assistant response blocks the suffix. The diagnostic does not log prompts, tool inputs/results, account/session identifiers, or hashes; it cannot authorize automatic replay.

New regression tests verify original rejection → corrected continuation, unsafe tool-part negatives, repeated transport failures, and reply-anchor resume after historical compaction. The build-verification helper now uses the exact CI/release reproducibility flags (`-trimpath -buildvcs=false`).

**Limits:** This does not automatically repair all previously failed real Desktop sessions. A `suffix_rejected` caused by an ordinary user turn, unmatched checkpoint, duplicate assistant anchors, unknown tool results, or a dead native MCP callback still fails closed. Native recovery of such a turn requires authenticated provenance of the failed request and may require explicit read-only recovery; blindly deleting an error message would be unsafe. Real 350–500K-token Desktop testing, multi-process NTT/GTT upgrades, SIGKILL and complete 80-minute waits remain separate acceptance gates, not claimed by this patch.

## Previous candidate: v0.2.8-rc.1 — native tmux auto-compaction ownership fix

This is an **experimental pre-release** of the distributable Claude TUI plugin, based on v0.2.7. It is not a claim that every long-session 502 is fixed.

**Bug fixed:** On client-owned Claude Desktop sessions, Go Runtime set `DISABLE_AUTO_COMPACT=1` for the Bun wrapper. A tmux server that predated the wrapper could fail to pass that flag to the actual native Claude Code process. This release explicitly sets `DISABLE_AUTO_COMPACT=1` in the native launch command, and explicitly removes the flag for standalone sessions that should retain native auto-compaction. Tests run the actual native launch shell with both opposite inherited tmux environments.

**Scope:** No Magpie core modifications, no changes to the Go Runtime executable or MCP tool-result replay guard; existing transcript/state formats remain compatible. Existing already-running native Claude children do not receive the setting until their next fresh launch/resume. Never interrupt a real tool operation just to apply this update.

**Unresolved:** Long genuine Desktop `/compact` at 400–500K tokens, process hard-kill recovery, and concurrent native Claude memory pressure remain unproven. The 2026-10-17 NTT 502 involved both client disconnects and severe 1 GiB VPS memory/IO contention, so this targeted fix cannot eliminate every such failure.

To install this exact candidate after publication:

```sh
magpie plugin add github:Guuuu233/magpie-claude-tui-plugin#v0.2.8-rc.1
```

## Previous stable release: v0.2.7 — native Claude quota accuracy and interactive bridge reliability

This is the **non-prerelease v0.2.7** of the standalone `magpie-claude-tui-plugin`, promoted from the tested `v0.2.7-rc.4` candidate without additional Runtime behavior changes. It remains an **unofficial experimental third-party integration**, not a claim that all clients, recovery paths or subscription use cases have been certified. No Magpie source modification is required. **A GitHub Release does not automatically upgrade existing VPS installations.**

The candidate's release checks passed, including offline plugin/MCP integration, Go race tests, packaged-binary/source verification and tarball checks. Real-Claude acceptance on the GTT and NTT VPS deployments is described below. Long real Desktop `/compact`, hard-kill recovery of existing user sessions and a full 80-minute tool wait remain outside the verified scope.

- Native Claude Code `/usage` is the default quota source. Direct OAuth usage calls require an explicit `usageMode: "direct"` option and have a separate cache. No silent fallback to direct OAuth.
- **Quota refresh repair:** native `/usage` now runs with `--output-format json --tools "" --strict-mcp-config --setting-sources "" --no-session-persistence` and parses the authenticated CLI result envelope instead of expecting plaintext at the top level. `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is dropped **only from the ephemeral quota-query subprocess** so a VPS service with strict inference privacy can retrieve up-to-date quota windows; `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING` and `DISABLE_AUTOUPDATER` remain set. No ordinary Claude conversation, Desktop transcript, login or runtime is changed by reading quota. An unreadable result still fails closed instead of displaying fabricated zero usage.
- **Authentication error precision:** `/usage` also shows recent request counts. `Last 7d · 403 requests · 62 sessions` must not be mistaken for an HTTP 403 rejection. Numeric HTTP 401/403 is treated as an auth denial only when accompanied by an HTTP/status/error/response indicator; explicit "not signed in" and "Forbidden" errors still fail closed. Reproducible tests cover both cases.
- Keep the original MCP tool callback on an HTTP disconnect even before registration; prevent repeated or delayed disconnect callbacks from terminating a newer continuation. Preserve the existing maximum 90-minute interactive tool wait; no side-effecting tool replay.
- Coordinate long-running tool deadlines: the plugin-owned ephemeral `magpie` MCP server requests an 80-minute call timeout while the native callback has a 90-minute retention ceiling. This prevents the previous 30-minute MCP setting from expiring before the outer live callback; actual Claude Code acceptance and long-duration behavior still require isolated real-CLI canary verification.
- Check the existing per-tmux-child `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS=0` setting using an actual shell launch test. This prevents Claude Code 2.1.212+ from backgrounding a private MCP call instead of returning its synchronous result; the Wrapper already set it, so no redundant Go environment override is introduced.
- Validate the installed package's complete signed MCP handoff with an isolated fake Claude. Wrong tool IDs and replay are safely rejected; real Claude authentication and long-duration behavior remain outside this test's scope.
- Ship `magpie-tui-doctor` as a read-only command to catch duplicate enabled adapters, runtime port drift, file permissions/ownership, and symlinked runtime state. It never handles login credentials or modifies services.
- Test against upstream Magpie v0.1.1268 in the host-compatibility matrix. Fail closed on missing cross-plugin session signatures; never replay uncertain write operations.
- Rebuild and checksum-verify all bundled Darwin/Linux arm64/x64 Runtime and MCP Helper executables before packing. Builds use Go 1.27.1 with `-trimpath -buildvcs=false` to avoid repository revision/dirty-tree stamping changing the binary after a commit; source provenance comes from the tagged Git commit, not embedded VCS metadata.
- Manual GitHub release is now fail-closed: it requires merged `main`, an exact `package.json` version tag, source-identical binaries, all offline integration tests, and a complete unpacked npm install archive. It releases the `.tgz` with its digest alongside the binary assets, without modifying or pushing `main` as a side effect. No release is triggered by this PR.
- For externally supervised systemd runtimes, `runtimePortFile: "/absolute/path/to/runtime/port"` is a plugin-only protection against restart-induced port drift. The host may retain the original `runtimeURL`, but each signed plugin request targets the current local-only port from the owner-private file; malformed or symlinked files fail closed. Two repeatable negative/positive tests cover this behavior.
- **Context authority:** persisted Claude Desktop sessions now own automatic compaction. The private native Claude Code child is started with `DISABLE_AUTO_COMPACT=1`; an explicit Desktop `/compact` remains a separate, tool-free summarization request. One-shot sessions without a stable external session ID keep their native auto-compaction. This does **not** remove the separate native transcript that Claude Code requires for tool-result continuations or guarantee identical token meters: after Desktop rewrites its transcript, native resume is allowed only through the existing proven checkpoint/reply-anchor policy, and unknown/dirty tool history stays fail-closed. Existing already-running native children do not inherit the new environment until their next fresh launch/resume; do not kill or replay live tools to force this change.

**Known host limitation:** Magpie v0.1.1268 invokes hooks from all installed plugins. Two enabled plugins claiming `claude-tui` can still overwrite each other's `x-g3-hook-*` headers in the host. A third-party plugin cannot guarantee host-wide hook isolation. The provider's fetch refuses an invalid proof, and the packaged doctor detects duplicate installs, but a separate upstream host fix is needed to make arbitrary cross-plugin hook interference impossible. **No Magpie core patch is included in this package.**

Deployment status (as of 2026-10-17): the rc.4 candidate was **manually deployed and verified on both GTT and NTT VPS production runtimes**, preserving original states/keys and independent rollback copies. Tested with real Claude subscriptions: signed model response, live MCP continuation, 550 KiB synthetic archival compaction, 130-second tool-result delay, runtime port-drift recovery, and live 5h/7d quota parsing with a 403-request counter. The user's local Mac application and existing Claude Desktop sessions were **not** upgraded. These tests do **not** certify a real 500k-token Desktop `/compact`, hard-kill recovery of a real user session, or a complete 80-minute tool wait. Old orphan tool callbacks continue to fail closed.

## Installation

Use the installable archive attached to this release or install the matching GitHub tag through Magpie's plugin manager:

```sh
magpie plugin add github:Guuuu233/magpie-claude-tui-plugin#v0.2.7
```

If upgrading a systemd-managed runtime, preserve the existing session/key state and update both the plugin spec and the Runtime executable path to the **same** packaged version. Do not restart while real Claude tools are active. Retire old post-start scripts that re-register a prior plugin; ensure exactly one enabled `claude-tui` provider. The archive includes `magpie-tui-doctor` for a read-only preflight.

## Earlier release: v0.2.6 — accurate Claude quota windows

This maintenance release fixes Claude TUI quota cards that stayed stale or showed no account data when the local Claude Code `/usage` output did not contain plan allowance windows. The plugin now reads available OAuth usage windows from the selected Claude profile.

## Changes

- Read the profile's OAuth access token and request current 5-hour, 7-day, and available model-specific utilization from Anthropic's official host.
- Keep successful results in process memory for 60 seconds while preserving Magpie's own quota cache behavior.
- Retain the local CLI `/usage` fallback for profiles whose credentials are stored outside `.credentials.json`.
- Report authentication, network, rate-limit, and response errors without inventing zero usage.

## Data handling and limits

The request is a body-free HTTPS `GET` to `https://api.anthropic.com/api/oauth/usage`. It sends the selected profile's OAuth **access token** only as a bearer credential to `api.anthropic.com`; it does not send prompts, transcripts, or the refresh token. The plugin does not log or return the access token and does not refresh OAuth credentials. This OAuth usage route has no public stability documentation and may change or rate-limit requests. Existing account and Magpie runtime configuration is not replaced by the plugin update.

## Upgrade

Update the plugin on the host that runs Magpie, then refresh its quota page. Installing a GitHub release does not automatically upgrade a plugin already installed on a VPS.

```sh
magpie plugin add github:Guuuu233/magpie-claude-tui-plugin#v0.2.6
```

CI uses synthetic credentials and mock responses; it does not access a real Claude account.
