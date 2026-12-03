"use strict";

/**
 * Wisp supervisor: starts Cerberus and checks for fast-forward updates.
 * Requires Git and read access to the configured GitHub branch.
 * GitHub is authoritative for tracked source files; local config.js is preserved.
 */
const { spawn, spawnSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const root = path.resolve(__dirname, "..");
const branch = process.env.CERBERUS_UPDATE_BRANCH || "main";
const interval = Math.max(60, Number(process.env.CERBERUS_UPDATE_SECONDS) || 300) * 1000;
let bot = null;
let stopping = false;
let checking = false;


function command(cmd, args, cwd = root) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: "inherit", env: process.env });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(cmd + " exited with code " + code)));
  });
}
function output(cmd, args, cwd = root) {
  const result = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 30000 });
  if (result.status !== 0) throw new Error((result.stderr || result.error?.message || cmd + " failed").trim());
  return result.stdout.trim();
}
function dependenciesHealthy(directory = root) {
  // Catch partially installed discord.js before Discord's READY event.
  return fs.existsSync(path.join(directory, "node_modules/discord.js/src/structures/ClientUser.js"));
}
async function installAndBuild(directory = root) {
  const locked = ["npm-shrinkwrap.json", "package-lock.json"].some(file => fs.existsSync(path.join(directory, file)));
  const installMode = locked ? "ci" : "install";
  console.log(`[Cerberus updater] Running npm ${installMode} and building`);
  await command("npm", [installMode, "--include=dev"], directory);
  if (!dependenciesHealthy(directory)) throw new Error("discord.js installation is incomplete (ClientUser.js missing)");
  await command("npm", ["run", "build"], directory);
}
function startBot() {
  if (stopping) return;
  console.log("[Cerberus updater] Starting bot");
  bot = spawn(process.execPath, ["dist/index.js"], { cwd: root, stdio: "inherit", env: process.env });
  bot.on("error", err => console.error("[Cerberus updater] Bot start error:", err.message));
  bot.on("exit", (code, signal) => {
    bot = null;
    if (stopping) return;
    console.error("[Cerberus updater] Bot exited:", code, signal, "- supervisor exiting for Wisp restart");
    process.exit(code || 1);
  });
}
async function stopBot() {
  if (!bot) return;
  const current = bot;
  await new Promise(resolve => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    current.once("exit", finish);
    current.kill("SIGTERM");
    const timeout = setTimeout(() => { if (current.exitCode === null) current.kill("SIGKILL"); finish(); }, 15000);
    timeout.unref();
  });
}
async function restartBot() {
  // Prevent the exit listener from terminating the supervisor during intentional restart.
  const old = bot;
  if (old) {
    bot = null;
    old.removeAllListeners("exit");
    await new Promise(resolve => {
      old.once("exit", resolve);
      old.kill("SIGTERM");
      const timer = setTimeout(() => { if (old.exitCode === null) old.kill("SIGKILL"); resolve(); }, 15000);
      timer.unref();
    });
  }
  startBot();
}

async function updateWithoutCheckout() {
  const remoteUrl = process.env.CERBERUS_UPDATE_REPO || "https://github.com/solaristechsvcs/cerberus.git";
  const stateFile = path.join(root, ".cerberus-update.json");
  const ref = "refs/heads/" + branch;
  const head = output("git", ["ls-remote", "--exit-code", "--", remoteUrl, ref]).split(/\s+/)[0];
  let state;
  try { state = JSON.parse(fs.readFileSync(stateFile, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (state?.commit === head && dependenciesHealthy() && fs.existsSync(path.join(root, "dist/index.js"))) return;

  const work = fs.mkdtempSync(path.join(root, ".cerberus-stage-"));
  try {
    await command("git", ["clone", "--quiet", "--depth", "1", "--single-branch", "--branch", branch, "--", remoteUrl, "repo"], work);
    const checkout = path.join(work, "repo");
    const commit = output("git", ["rev-parse", "HEAD"], checkout);
    await installAndBuild(checkout);
    if (stopping) return;

    const files = output("git", ["ls-files", "-z"], checkout).split("\0").filter(Boolean);
    for (const file of files) {
      if (file === "config.js") continue;
      const source = path.join(checkout, file);
      if (!fs.lstatSync(source).isFile()) throw new Error("Unsupported tracked file: " + file);
      const target = path.join(root, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const incoming = path.join(work, "incoming");
      fs.copyFileSync(source, incoming);
      fs.renameSync(incoming, target);
    }

    const swaps = [];
    try {
      for (const name of ["node_modules", "dist"]) {
        const target = path.join(root, name);
        const backup = path.join(work, "old-" + name);
        const existed = fs.existsSync(target);
        if (existed) fs.renameSync(target, backup);
        swaps.push({ target, backup, existed, installed: false });
        fs.renameSync(path.join(checkout, name), target);
        swaps[swaps.length - 1].installed = true;
      }
      fs.writeFileSync(path.join(work, "state"), JSON.stringify({ commit }) + "\n");
      fs.renameSync(path.join(work, "state"), stateFile);
    } catch (error) {
      for (const swap of swaps.reverse()) {
        if (swap.installed) fs.rmSync(swap.target, { recursive: true, force: true });
        if (swap.existed) fs.renameSync(swap.backup, swap.target);
      }
      throw error;
    }
    console.log("[Cerberus updater] Installed GitHub revision " + commit.slice(0, 12) + "; local config.js preserved.");
    await restartBot();
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

async function update() {
  if (checking || stopping) return;
  checking = true;
  try {
    if (!fs.existsSync(path.join(root, ".git"))) {
      await updateWithoutCheckout();
      return;
    }
    // GitHub is authoritative for tracked application files. config.js is the
    // only tracked local file we preserve; all other tracked edits are replaced.
    await command("git", ["fetch", "--quiet", "origin", branch]);
    const local = output("git", ["rev-parse", "HEAD"]);
    const remote = output("git", ["rev-parse", "FETCH_HEAD"]);
    const dirty = output("git", ["status", "--porcelain", "--untracked-files=no", "--", ".", ":(exclude)config.js"]);
    if (local === remote && !dirty) {
      if (!dependenciesHealthy() || !fs.existsSync(path.join(root, "dist/index.js"))) {
        await installAndBuild();
        if (!bot) startBot();
      }
      return;
    }
    const ancestor = spawnSync("git", ["merge-base", "--is-ancestor", local, remote], { cwd: root });
    if (ancestor.status !== 0) {
      console.warn("[Cerberus updater] Branch has diverged; refusing to overwrite local commits.");
      return;
    }
    console.log("[Cerberus updater] Syncing tracked application files to:", remote.slice(0, 12));
    // Preserve local production credentials outside the repository.
    const configPath = path.join(root, "config.js");
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "cerberus-config-"));
    const backupPath = path.join(backupDir, "config.js");
    const hadConfig = fs.existsSync(configPath);
    if (hadConfig) fs.copyFileSync(configPath, backupPath);
    try {
      // Explicitly approved: discard tracked local edits except config.js.
      // Untracked files are left untouched.
      await command("git", ["reset", "--hard", remote]);
    } finally {
      try {
        if (hadConfig) fs.copyFileSync(backupPath, configPath);
        else if (fs.existsSync(configPath)) fs.rmSync(configPath);
      } finally {
        fs.rmSync(backupDir, { recursive: true, force: true });
      }
    }
    console.log("[Cerberus updater] GitHub files updated; local config.js preserved.");
    await installAndBuild();
    console.log("[Cerberus updater] Build successful. Restarting bot.");
    await restartBot();
  } catch (error) {
    console.error("[Cerberus updater] Update failed:", error.message);
    // Leave the current bot process running if update/build failed.
  } finally { checking = false; }
}
async function main() {
  // Fetch updated source before building; otherwise an old TypeScript error can prevent updates entirely.
  await update();
  if (!bot) {
    if (!dependenciesHealthy() || !fs.existsSync(path.join(root, "dist/index.js"))) await installAndBuild();
    startBot();
  }
  setInterval(update, interval).unref();
}
process.on("SIGTERM", () => { stopping = true; if (bot) bot.kill("SIGTERM"); else process.exit(0); });
process.on("SIGINT", () => { stopping = true; if (bot) bot.kill("SIGINT"); else process.exit(0); });
main().catch(error => { console.error("[Cerberus updater] Startup failed:", error.message); process.exit(1); });
