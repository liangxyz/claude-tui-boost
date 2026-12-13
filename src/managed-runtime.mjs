// src/managed-runtime.mjs — plugin-center managed mode.
//
// Loaded when `server(input)` is called without options (a plain
// `magpie plugin add`, including Discover one-click). The default server must
// load safely with NO config side effects; the owned runtime only starts
// lazily inside account-scoped hooks after the user signs in.
//
// Automatic sign-in owns a fresh private profile, prepares tmux in a visible
// terminal, runs official Claude auth login and verifies auth status. The
// advanced method retains explicit already-signed-in profile/model selection.
// Both return the host's OAuth auto contract with an opaque local account key.
// Native Windows is unsupported. There is no postinstall or global service.
import { createHash, createHmac, randomBytes } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { chmod, mkdir, readFile } from "node:fs/promises";
import { homedir, platform } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createHooks, PROVIDER_ID, _internal } from "./index.mjs";
import { readClaudeUsage } from "./claude-usage.mjs";
import { runtimeEnvironment } from "./runtime-environment.mjs";
import { beginFirstConnect, findExecutable, setupEnvironment } from "./first-connect.mjs";
import { isDrvFsPath, isPrivateFileMode, probeWslDeps, resolveWslPaths, wslEnvAssignments, wslPathExport, wslShellQuote } from "./wsl.mjs";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPERVISOR = join(packageRoot, "scripts", "managed-runtime-supervisor.mjs");

const hex = n => randomBytes(n).toString("hex");
const sha = value => createHash("sha256").update(value).digest("hex");

function waitForDisconnect(runtime, signal) {
  if (runtime.disconnectError || signal.aborted) return;
  return new Promise(resolveWait => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolveWait();
    };
    const timer = setTimeout(finish, 1000);
    signal.addEventListener("abort", finish, { once: true });
    runtime.disconnected.then(finish);
  });
}

function withRuntimeStreamErrors(response, runtime, signal) {
  if (!response.body) return response;
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const input = new WritableStream({
    start(controller) {
      // Propagate cancellation from the consumer to the Runtime response.
      writer.closed.catch(error => controller.error(error));
    },
    write: chunk => writer.write(chunk),
    close: () => writer.close(),
    async abort(error) {
      await waitForDisconnect(runtime, signal);
      return writer.abort(signal.aborted ? error : runtime.disconnectError ?? error);
    },
  });
  return new Response(response.body.pipeThrough({ readable, writable: input }), response);
}

// ---------- serialized account key (opaque to the host GUI) ----------
// The stored api key carries everything the lazy hooks need to start the
// account's own runtime: validated inputs + a managed secret used only for
// local proof/session derivation. The runtime's own connection key is
// separate, generated per-state-dir, and never leaves the state dir.
const encodeKey = spec => "mgtui1." + Buffer.from(JSON.stringify(spec), "utf8").toString("base64url");
function decodeKey(key) {
  if (typeof key !== "string" || !key.startsWith("mgtui1.")) return null;
  let spec;
  try { spec = JSON.parse(Buffer.from(key.slice(7), "base64url").toString("utf8")); } catch { return null; }
  if (!spec || spec.v !== 1 || typeof spec.profile !== "string" ||
      !Array.isArray(spec.models) || spec.models.length === 0 ||
      typeof spec.managed !== "string" || typeof spec.state !== "string") return null;
  return spec;
}

// ---------- input validation ----------
const MODEL_ID = /^[A-Za-z0-9_.:/-]{1,128}$/;
const modelList = raw => {
  const ids = String(raw ?? "").split(",").map(s => s.trim()).filter(Boolean);
  if (ids.length === 0 || ids.length > 32 || ids.some(id => !MODEL_ID.test(id) || ["__proto__", "constructor", "prototype"].includes(id))) {
    throw new Error("models must be 1-32 explicit runtime model ids (comma-separated)");
  }
  return [...new Set(ids)];
};

// The selected profile must be an absolute, real directory owned by the
// account. Relative paths, escapes and symlinked dirs are refused — the
// profile is read by Claude after opt-in, never modified here.
function profileDir(raw, home = realpathSync(homedir())) {
  const value = String(raw ?? "").trim();
  if (!value || !isAbsolute(value)) throw new Error("Claude profile dir must be an absolute path");
  let st;
  try { st = lstatSync(value); } catch { throw new Error(`Claude profile dir does not exist: ${value}`); }
  if (st.isSymbolicLink()) throw new Error(`Claude profile dir ${value} is a symlink; pass the real directory`);
  if (!st.isDirectory()) throw new Error(`Claude profile dir is not a directory: ${value}`);
  const real = realpathSync(value);
  if (real !== home && !real.startsWith(home + sep)) {
    throw new Error(`Claude profile dir must live under the user's home (${home}); outside paths are not owned state`);
  }
  return real;
}

function assertNoSymlinkPath(path, finalKind = "any") {
  const target = resolve(path);
  const m = target.match(/^[A-Za-z]:\\/);
  let current = m ? m[0] : sep;
  const rest = m ? target.slice(m[0].length) : target;
  for (const component of rest.split(sep).filter(Boolean)) {
    current = join(current, component);
    let st;
    try { st = lstatSync(current); } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
    if (st.isSymbolicLink()) throw new Error(`managed state path contains a symlink: ${current}`);
    const final = current === target;
    if (!final && !st.isDirectory()) throw new Error(`managed state path has a non-directory ancestor: ${current}`);
    if (final && finalKind === "directory" && !st.isDirectory()) throw new Error(`managed state path is not a directory: ${current}`);
    if (final && finalKind === "file" && !st.isFile()) throw new Error(`managed state path is not a regular file: ${current}`);
  }
}

async function ensurePrivateDirectory(path) {
  assertNoSymlinkPath(path, "directory");
  await mkdir(path, { recursive: true, mode: 0o700 });
  assertNoSymlinkPath(path, "directory");
  await chmod(path, 0o700);
}

function profileRoutesLoopback(profile, env) {
  const setting = /ANTHROPIC_[A-Z_]*URL[^=:/]*[=:][^/]*\/\/(127\.0\.0\.1|localhost)(?::\d+)?(?:[/?#\s"']|$)/i;
  for (const name of ["settings.env", "settings.json"]) {
    const path = join(profile, name);
    assertNoSymlinkPath(path, "file");
    let content;
    try { content = readFileSync(path, "utf8"); }
    catch (error) { if (error?.code === "ENOENT") continue; throw error; }
    if (setting.test(content)) return true;
  }
  for (const name of ["ANTHROPIC_BASE_URL", "ANTHROPIC_API_URL", "ANTHROPIC_BEDROCK_BASE_URL"]) {
    if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:[/?#]|$)/i.test(env[name] ?? "")) return true;
  }
  return false;
}

// ---------- dependency probes (actionable, no installs, no spawning) ----------
async function probeDeps(env = process.env, os = platform()) {
  if (os === "win32") {
    const wsl = await probeWslDeps({ env });
    if (!wsl.wsl) return { wsl: null, bun: null, tmux: null, claude: null };
    return { bun: wsl.bun, tmux: wsl.tmux, claude: wsl.claude, arch: wsl.arch, node: wsl.node };
  }
  const clean = setupEnvironment(env, realpathSync(env.HOME || homedir()));
  return {
    bun: await findExecutable("bun", clean) ?? (process.versions?.bun ? process.execPath : null),
    tmux: await findExecutable("tmux", clean),
    claude: await findExecutable("claude", clean),
  };
}
const missingDeps = d => ["wsl", "bun", "tmux", "claude"].filter(k => k in d && !d[k]);

// The plugin sends the connection key through the supervisor's stdin. The
// supervisor persists the key for the Runtime and the plugin signs requests
// with its own copy.
const runtimeKey = spec => createHmac("sha256", spec.managed).update("magpie-tui-runtime-key/v1").digest("hex");
const depsHint = (missing, os = platform()) =>
  `missing dependencies${os === "win32" ? " in WSL2" : ""}: ${missing.join(", ")}. ` +
  `Install them${os === "win32" ? " inside your default WSL2 Linux distribution" : " yourself"} (no automatic global install is attempted): ` +
  `bun → https://bun.sh, tmux → your package manager, claude → https://claude.com/claude-code.` +
  (os === "win32" ? ` Windows runs the Claude TUI runtime inside WSL2 via wsl.exe.` : "");

// ---------- runtime entry resolution (bundled prebuilt, no Go required) ----------
function runtimeEntry(os = process.platform, cpuArch = process.arch) {
  const plat = os === "win32" ? "linux" : { darwin: "darwin", linux: "linux" }[os];
  const arch = { arm64: "arm64", x64: "amd64" }[cpuArch] ?? cpuArch;
  const candidates = [
    plat ? join(packageRoot, "bin", `magpie-tui-runtime.${plat}-${arch}`) : null,
    os === "win32" ? null : join(packageRoot, "bin", "magpie-tui-runtime"),
  ].filter(Boolean);
  for (const entry of candidates) {
    let stat;
    try { stat = statSync(entry); }
    catch (error) {
      if (error?.code === "ENOENT") continue;
      throw new Error(`Cannot access selected Runtime ${entry}. Reinstall the complete plugin package or rebuild the Runtime from this plugin version.`, { cause: error });
    }
    if (stat.isFile() && (os === "win32" || (stat.mode & 0o111))) return entry;
    throw new Error(`Selected Runtime ${entry} must be an executable file. Restore its executable permissions or reinstall the complete plugin package.`);
  }
  return null;
}
const bridgeEntry = () => {
  for (const name of ["magpie-tui-bridge"]) {
    const p = join(packageRoot, "bin", name);
    try { if (statSync(p).isFile()) return p; } catch {}
  }
  return null;
};
const helperEntry = (os = process.platform, cpuArch = process.arch) => {
  const plat = os === "win32" ? "linux" : { darwin: "darwin", linux: "linux" }[os];
  const arch = { arm64: "arm64", x64: "amd64" }[cpuArch] ?? cpuArch;
  for (const p of [os === "win32" ? null : join(packageRoot, "bin", "magpie-tui-mcp-helper"), plat && join(packageRoot, "bin", `magpie-tui-mcp-helper.${plat}-${arch}`)].filter(Boolean)) {
    try { if (statSync(p).isFile() && (os === "win32" || (statSync(p).mode & 0o111))) return p; } catch {}
  }
  return null;
};

// ---------- per-account lazy runtime ----------
// Lock identity is the stored key itself — account-scoped and stable across
// hot reloads within the same host process; never a shared default map.
const accounts = new Map(); // key -> Promise<owned>

export function createManagedHooks({
  input = {},
  deps,
  onboarding = beginFirstConnect, // hermetic terminal/login test seam
  spawnRuntime,           // test seam: (argv, opts) => child process
  runtimeEntry: entryOf,  // test seam: () => runtime entry path
  transport,              // test seam: forwarded to createHooks fetch
  usageReader = readClaudeUsage, // test seam: isolated account-scoped quota reads
  env = process.env,
  os = platform(),
} = {}) {
  const home = realpathSync(env.HOME || env.USERPROFILE || homedir());
  const stateRoot = typeof input.directory === "string" && isAbsolute(input.directory)
    ? join(input.directory, "magpie-claude-tui")
    : join(env.XDG_CONFIG_HOME || join(home, ".config"), "magpie-claude-tui");
  const dependencyProbe = deps ?? (() => probeDeps(env, os));
  const launch = spawnRuntime ?? ((argv, opts) => {
    if (os === "win32") {
      const wslEnv = { ...opts?.env };
      for (const name of ["HOME", "PATH", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "TMPDIR"]) delete wslEnv[name];
      if (wslEnv.CLAUDE_CONFIG_DIR) wslEnv.CLAUDE_CONFIG_DIR = opts.wslProfile;
      const jsRunner = opts?.wslRunner || "bun";
      const exports = [wslPathExport, ...wslEnvAssignments(wslEnv)].join(" ");
      const cmd = `${exports}; exec ${wslShellQuote(jsRunner)} ${argv.map(wslShellQuote).join(" ")}`;
      return spawn("wsl.exe", ["--", "/bin/sh", "-lc", cmd], {
        env: opts?.env,
        stdio: opts?.stdio ?? ["pipe", "ignore", "inherit"],
        windowsHide: true,
      });
    }
    return spawn(process.execPath, argv, opts);
  });
  const loaderCache = new Map(); // storedKey -> built loader options

  const safeChildEnv = profile => runtimeEnvironment({ ...setupEnvironment(env, home), CLAUDE_CONFIG_DIR: profile }, env);

  const waitForExit = (child, ms) => new Promise(resolveExit => {
    if (child.exitCode !== null || child.signalCode !== null) return resolveExit(true);
    const timer = setTimeout(() => resolveExit(false), ms);
    child.once("exit", () => { clearTimeout(timer); resolveExit(true); });
  });

  async function stopSupervisor(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try { child.stdin?.end(); } catch {}
    if (await waitForExit(child, 8000)) return;
    try { child.kill("SIGTERM"); } catch {}
    if (await waitForExit(child, 2000)) return;
    try { child.kill("SIGKILL"); } catch {}
    await waitForExit(child, 2000);
  }

  async function startAccount(spec) {
    if (profileDir(spec.profile, home) !== spec.profile || profileRoutesLoopback(spec.profile, safeChildEnv(spec.profile))) {
      throw new Error("Selected Claude profile is no longer safe for managed startup; choose a real dedicated profile without loopback Anthropic routing.");
    }
    let wslInfo = null;
    if (os === "win32") {
      wslInfo = await dependencyProbe();
      const missing = missingDeps(wslInfo);
      if (missing.length) throw new Error(depsHint(missing, os));
    }
    const targetArch = (os === "win32" && wslInfo?.arch) ? wslInfo.arch : process.arch;
    const entry = entryOf ? entryOf() : runtimeEntry(os, targetArch);
    if (!entry) throw new Error(
      "no bundled magpie-tui-runtime binary for this platform in the package " +
      "(expected bin/magpie-tui-runtime[.<os>-<arch>]). The package ships " +
      "darwin/linux arm64+x64; other platforms are unsupported.");
    const bridge = bridgeEntry();
    const helper = helperEntry(os, targetArch);
    const accountDir = join(stateRoot, "accounts", sha(spec.managed).slice(0, 16));
    const stateDir = join(accountDir, "state");
    await ensurePrivateDirectory(stateRoot);
    await ensurePrivateDirectory(join(stateRoot, "accounts"));
    await ensurePrivateDirectory(accountDir);
    const readyFile = join(accountDir, `.ready-${hex(16)}.json`);
    assertNoSymlinkPath(readyFile, "file");

    const paths = [SUPERVISOR, entry, stateDir, readyFile, bridge, helper, spec.profile];
    const [targetSupervisor, targetEntry, targetStateDir, targetReady, targetBridge, targetHelper, targetProfile] =
      os === "win32" ? await resolveWslPaths(paths, { env }) : paths;
    const stateOnWindowsDrive = os === "win32" ? /^[A-Za-z]:[\\/]/.test(stateDir) : isDrvFsPath(targetStateDir);
    const key = runtimeKey(spec);

    const args = [
      targetSupervisor,
      "--attach",
      "--managed-key-stdin",
      "--runtime", targetEntry,
      "--state-dir", targetStateDir,
      "--ready-file", targetReady,
    ];
    if (bridge) args.push("--runtime-arg", "--bridge", "--runtime-arg", targetBridge);
    if (helper) args.push("--runtime-arg", "--helper", "--runtime-arg", targetHelper);
    args.push("--runtime-arg", "--claude-config-dir", "--runtime-arg", targetProfile);
    args.push("--runtime-arg", "--models", "--runtime-arg", spec.models.join(","));

    const child = launch(args, {
      env: safeChildEnv(spec.profile),
      stdio: ["pipe", "ignore", "pipe"],
      wslRunner: wslInfo?.bun || wslInfo?.node || "bun",
      wslProfile: targetProfile,
    });
    let supervisorOutput = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", chunk => {
      supervisorOutput = (supervisorOutput + chunk).slice(-4096);
    });
    let disconnectError;
    const disconnected = new Promise(resolveDisconnect => {
      const disconnect = reason => {
        disconnectError ??= new Error(`Claude TUI Runtime disconnected (${reason})`);
        resolveDisconnect(disconnectError);
      };
      child.once("error", error => disconnect(error.message));
      child.once("close", (code, signal) => {
        const diagnostic = /^managed-supervisor: ([^\r\n]+)$/m.exec(supervisorOutput)?.[1];
        disconnect(diagnostic ?? signal ?? `supervisor exit code ${code}`);
      });
      child.stdin.on("error", () => disconnect("supervisor key pipe closed"));
    });
    const exited = disconnected.then(error => { throw error; });
    exited.catch(() => {});
    try {
      child.stdin.write(`${key}\n`);
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        try {
          assertNoSymlinkPath(readyFile, "file");
          const ready = JSON.parse(await Promise.race([readFile(readyFile, "utf8"), exited]));
          const pidMatches = os === "win32"
            ? (Number.isSafeInteger(ready?.supervisorPid) && ready.supervisorPid >= 1)
            : (Number.isSafeInteger(child.pid) && ready?.supervisorPid === child.pid);
          const stateMatches = ready?.stateDir === resolve(stateDir) || ready?.stateDir === targetStateDir;
          const claimPath = join(stateDir, ".managed-live");
          assertNoSymlinkPath(claimPath, "file");
          const ownerClaim = (await readFile(claimPath, "utf8")).trim();
          const ownerMatches = Number.isSafeInteger(ready?.ownerSupervisorPid) && ready.ownerSupervisorPid >= 1 &&
            ready.ownerSupervisorPid === Number(ownerClaim.split(/\s+/)[0]) && ready.ownerClaim === ownerClaim;
          if (!pidMatches || !ownerMatches ||
              !Number.isSafeInteger(ready?.pid) || ready.pid < 1 ||
              !Number.isInteger(ready?.port) || ready.port < 1 || ready.port > 65535 ||
              !stateMatches) {
            throw new Error("managed runtime readiness did not match the current owned supervisor");
          }
          const modelsPath = join(stateDir, "models.json");
          assertNoSymlinkPath(stateDir, "directory");
          assertNoSymlinkPath(modelsPath, "file");
          // The WSL supervisor owns the native key file and validates its proof before publishing readiness.
          if (!stateOnWindowsDrive) {
            const keyPath = join(stateDir, "key");
            assertNoSymlinkPath(keyPath, "file");
            const keyHex = await readFile(keyPath, "utf8");
            if (keyHex.trim() !== key || !isPrivateFileMode(statSync(keyPath).mode, os)) {
              throw new Error("managed runtime key file did not match the account-owned private key");
            }
          }
          const descriptor = JSON.parse(await readFile(modelsPath, "utf8"));
          const reported = descriptor?.models;
          if (!reported || typeof reported !== "object" || Array.isArray(reported)) {
            throw new Error("managed runtime returned a malformed model capability map");
          }
          for (const [id, model] of Object.entries(reported)) {
            if (!MODEL_ID.test(id) || !model || typeof model !== "object" || Array.isArray(model) ||
                (model.id !== undefined && model.id !== id) ||
                (model.name !== undefined && typeof model.name !== "string")) {
              throw new Error("managed runtime returned a malformed model capability id");
            }
          }
          const missing = spec.models.filter(id => !Object.hasOwn(reported, id));
          if (missing.length) throw new Error(`managed runtime did not report configured model id(s): ${missing.join(", ")}`);
          const models = Object.fromEntries(spec.models.map(id => [id, { ...reported[id] }]));
          if (disconnectError) throw disconnectError;
          return {
            url: `http://127.0.0.1:${ready.port}/v1/`,
            models,
            disconnected,
            get disconnectError() { return disconnectError; },
          };
        } catch (error) {
          if (disconnectError) throw disconnectError;
          if (error?.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
          await new Promise(r => setTimeout(r, 60));
        }
      }
      throw new Error("managed runtime did not report ready in time");
    } catch (error) {
      await stopSupervisor(child);
      throw error;
    }
  }

  function runtimeForAccount(key, spec) {
    let pending = accounts.get(key);
    if (!pending) {
      pending = startAccount(spec);
      accounts.set(key, pending);
      const clear = () => { if (accounts.get(key) === pending) accounts.delete(key); };
      pending.then(runtime => runtime.disconnected.then(clear), clear);
    }
    return pending;
  }

  function requireAccount(auth) {
    const spec = auth?.type === "api" ? decodeKey(auth.key) : null;
    if (!spec) {
      throw Object.assign(
        new Error("Claude TUI managed runtime is not signed in — use the plugin's sign-in to select a profile and models"),
        { signIn: "expired" });
    }
    return spec;
  }

  // Managed mode shares one hooks object across config/chat.headers/loader —
  // one proof key binds them, the account key is only used inside fetch.
  const managedProofKey = randomBytes(32);
  const proof = _internal.proofHmac(managedProofKey);

  return {
    async config(config) {
      config.provider ??= {};
      // Safe no-side-effect surface: provider declared, real model list is
      // only populated after sign-in via provider.models.
      config.provider[PROVIDER_ID] ??= { name: "Claude TUI", npm: "@ai-sdk/anthropic", models: {} };
    },
    "chat.headers"(input, output) {
      if (input?.model?.providerID !== PROVIDER_ID) return;
      const session = _internal.stableSession(input.sessionID);
      output.headers["x-g3-hook-session"] = session;
      output.headers["x-g3-hook-proof"] = proof(session);
    },
    auth: {
      provider: PROVIDER_ID,
      methods: [{
        type: "oauth",
        label: "自动安装并登录 Claude（推荐）",
        async authorize() {
          const session = await onboarding({ home, stateRoot, env, os, wslDeps: os === "win32" ? dependencyProbe : undefined });
          return {
            url: "",
            method: "auto",
            instructions: session.opened
              ? "已打开安装终端：自动准备 tmux 并启动官方 Claude 登录。请在浏览器完成授权；如需授权码，请粘贴到终端。Ctrl+C 可取消。"
              : `未能自动打开终端。请在运行 Magpie 的服务器上执行下列命令。SSH 登录会话可断线重连；将输出中的 authorizationURL 转交用户在本机浏览器授权，授权码只从标准输入提交：\n${session.command}`,
            async callback() {
              try {
                const prepared = await session.finish();
                const profile = profileDir(prepared.profile, home);
                if (profileRoutesLoopback(profile, {})) throw new Error("专用配置不能指向本地反向代理。");
                const missing = missingDeps(await dependencyProbe());
                if (missing.length) throw new Error(depsHint(missing, os));
                const spec = { v: 1, profile, models: modelList(prepared.models.join(",")), managed: hex(24) };
                spec.state = join(stateRoot, "accounts", sha(spec.managed).slice(0, 16), "state");
                const key = encodeKey(spec);
                // Verify the bundled runtime handshake before saving a successful account.
                await runtimeForAccount(key, spec);
                return { type: "success", key, metadata: { accountId: profile } };
              } catch (error) {
                return { type: "failed", error: error.message };
              }
            },
          };
        },
      }, {
        type: "oauth",
        label: "连接已登录 Claude",
        prompts: [
          { type: "text", key: "profileDir",
            message: "Dedicated native Claude config dir (absolute path under your home; Claude reads it after opt-in, the plugin never writes it)",
            placeholder: "/home/you/.magpie-claude-tui",
            validate: v => { try { profileDir(v, home); return undefined; } catch (e) { return e.message; } } },
          { type: "text", key: "models",
            message: "Model ids this runtime serves (comma-separated; real ids only — no fake capability list)",
            placeholder: "claude-opus-4-6, claude-sonnet-4-6",
            validate: v => { try { modelList(v); return undefined; } catch (e) { return e.message; } } },
        ],
        async authorize(inputs) {
          const profile = profileDir(inputs?.profileDir, home);
          if (profileRoutesLoopback(profile, env)) {
            throw new Error("Selected Claude profile routes Anthropic requests to a loopback gateway. Choose a dedicated profile that does not point to 127.0.0.1 or localhost.");
          }
          const spec = {
            v: 1,
            profile,
            models: modelList(inputs?.models),
            managed: hex(24),      // account-scoped state identity + proof secret
            state: null,           // filled below
          };
          spec.state = join(stateRoot, "accounts", sha(spec.managed).slice(0, 16), "state");
          const missing = missingDeps(await dependencyProbe());
          if (missing.length) throw new Error(depsHint(missing, os));
          // The GUI saves the opaque callback key as API auth. The callback
          // only connects the host to the selected local profile; it performs
          // and verifies no Claude login or OAuth exchange.
          return {
            url: "",
            method: "auto",
            instructions: "This connects to the existing logged-in Claude CLI in the selected profile. The plugin does not sign in or verify Claude login status.",
            async callback() {
              return {
                type: "success",
                key: encodeKey(spec),
                metadata: { accountId: spec.profile },
              };
            },
          };
        },
      }],
      async usage(getAuth) {
        const auth = await getAuth();
        const spec = auth?.type === "api" ? decodeKey(auth.key) : null;
        if (!spec) return { windows: [], error: "Claude TUI account configuration is invalid" };
        let profile;
        try {
          profile = profileDir(spec.profile, home);
        } catch {
          return { windows: [], error: "The Claude profile for this account is unavailable" };
        }
        return usageReader({ profileDir: profile, env: safeChildEnv(profile), os });
      },
      async loader(getAuth) {
        const auth = await getAuth();
        const spec = requireAccount(auth);
        const accountKey = auth.key;
        const runtime = await runtimeForAccount(accountKey, spec);
        if (loaderCache.has(accountKey)) return loaderCache.get(accountKey);

        // Each loader accepts the host's original endpoint URL and routes new
        // requests to the Runtime currently attached to this account.
        const send = async (_input, init) => {
          const current = await runtimeForAccount(accountKey, spec);
          if (init.signal.aborted) throw init.signal.reason;
          if (current.disconnectError) throw current.disconnectError;
          let response;
          try {
            response = await (transport ?? globalThis.fetch)(new URL("messages", current.url).href, init);
          } catch (error) {
            await waitForDisconnect(current, init.signal);
            if (init.signal.aborted) throw error;
            throw current.disconnectError ?? new Error("Claude TUI Runtime connection failed", { cause: error });
          }
          return withRuntimeStreamErrors(response, current, init.signal);
        };
        const hooks = createHooks({ runtimeURL: runtime.url, models: runtime.models }, send, managedProofKey);
        const authShim = async () => ({ type: "api", key: runtimeKey(spec) });
        const built = await hooks.auth.loader(authShim);
        if (runtime.disconnectError) throw runtime.disconnectError;
        loaderCache.set(accountKey, built);
        runtime.disconnected.then(() => {
          if (loaderCache.get(accountKey) === built) loaderCache.delete(accountKey);
        });
        return built;
      },
    },
    provider: {
      id: PROVIDER_ID,
      async models(provider, { auth } = {}) {
        const spec = auth?.type === "api" ? decodeKey(auth.key) : null;
        if (!spec) return provider.models ?? {};
        return Object.fromEntries(spec.models.map(id => [id, {
          id, name: id,
          capabilities: { attachment: true, input: { text: true, image: true, pdf: true }, output: { text: true } },
        }]));
      },
    },
  };
}
