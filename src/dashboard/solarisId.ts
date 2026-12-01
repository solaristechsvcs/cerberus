import crypto from "node:crypto";
import { Express, Request, Response } from "express";
import { Client, PermissionFlagsBits } from "discord.js";
import { DataTypes, Model, UniqueConstraintError } from "sequelize";
import { config } from "../config";
import { sequelize } from "../database";
import { AuthStore, cookieValue, DashboardSession } from "./auth";

class SolarisLink extends Model {
  declare discordId: string;
  declare accountName: string | null;
}
SolarisLink.init({
  identity: { type: DataTypes.STRING(64), primaryKey: true },
  discordId: { type: DataTypes.STRING(20), allowNull: false, unique: true },
  accountName: { type: DataTypes.STRING(255), allowNull: true }
}, { sequelize, tableName: "dashboard_solaris_links", timestamps: false });

export async function migrateSolarisLinkAccountName() {
  const query = sequelize.getQueryInterface();
  const columns = await query.describeTable("dashboard_solaris_links");
  if (!columns.accountName) {
    try {
      await query.addColumn("dashboard_solaris_links", "accountName", { type: DataTypes.STRING(255), allowNull: true });
    } catch (error) {
      if (!(await query.describeTable("dashboard_solaris_links")).accountName) throw error;
    }
  }
}

const digest = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
const random = () => crypto.randomBytes(32).toString("hex");
const lifetime = 10 * 60 * 1000;

export function solarisIdEnabled() {
  const settings = config.dashboard.solarisId;
  return Boolean(settings?.clientId && settings.clientSecret && config.dashboard.publicUrl.startsWith("https://") &&
    (settings.issuer ?? "https://id.solaristechsvcs.com").startsWith("https://"));
}

export function registerSolarisId(app: Express, client: Client, store: AuthStore,
  issueSession: (req: Request, res: Response, user: Omit<DashboardSession, "expiresAt">) => Promise<void>) {
  const settings = config.dashboard.solarisId;
  if (!settings?.clientId || !settings.clientSecret) return;
  const issuer = new URL(settings.issuer ?? "https://id.solaristechsvcs.com/realms/solaris-id");
  const origin = new URL(config.dashboard.publicUrl).origin;
  if (issuer.protocol !== "https:" || issuer.username || issuer.password || issuer.search || issuer.hash ||
      !origin.startsWith("https://")) {
    console.warn("Solaris ID requires HTTPS issuer and dashboard URLs.");
    return;
  }
  const base = issuer.href.replace(/\/$/, "");
  const endpoints = base + "/protocol/openid-connect";
  const callback = origin + "/oauth/solaris-id/callback";
  const cookie = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/oauth/solaris-id" };
  const cookieName = "cerberus_solaris_flow";

  async function begin(req: Request, res: Response, link: boolean) {
    const state = random();
    const verifier = random();
    const session = cookieValue(req, "cerberus_session") ?? "";
    await store.put(digest(state + verifier + (link ? session : "")), "state", null, Date.now() + lifetime);
    res.setHeader("Cache-Control", "no-store");
    res.cookie(cookieName, [state, verifier, link ? "link" : "login"].join("."), { ...cookie, maxAge: lifetime });
    const query = new URLSearchParams({
      client_id: settings!.clientId, redirect_uri: callback, response_type: "code", scope: "openid profile", state,
      nonce: state, code_challenge_method: "S256",
      code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
      ...(link ? { prompt: "login" } : {})
    });
    res.redirect(endpoints + "/auth?" + query);
  }

  app.get("/api/account/solaris-id", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const current = res.locals.dashboardSession as DashboardSession | undefined;
    if (!current) return res.sendStatus(401);
    const account = await SolarisLink.findOne({ where: { discordId: current.userId } });
    res.json({ linked: Boolean(account), accountName: account?.accountName ?? null });
  });
  app.get("/oauth/solaris-id/login", (req, res) => begin(req, res, false));
  app.post("/oauth/solaris-id/link", (req, res) => {
    if (req.get("origin") !== origin || !res.locals.dashboardSession) return res.sendStatus(403);
    return begin(req, res, true);
  });
  app.get("/oauth/solaris-id/callback", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const [state, verifier, mode] = (cookieValue(req, cookieName) ?? "").split(".");
    res.clearCookie(cookieName, cookie);
    const current = res.locals.dashboardSession as DashboardSession | undefined;
    const link = mode === "link";
    const session = cookieValue(req, "cerberus_session") ?? "";
    if (!/^[a-f0-9]{64}$/.test(state) || !/^[a-f0-9]{64}$/.test(verifier ?? "") || state !== req.query.state ||
        (mode !== "login" && !link) || (link && !current) || (req.query.iss && req.query.iss !== base) ||
        !await store.consumeState(digest(state + verifier + (link ? session : ""))) ||
        typeof req.query.code !== "string" || req.query.error) {
      return res.status(400).send("Invalid Solaris ID sign-in. Return to the dashboard and try again.");
    }
    try {
      const response = await fetch(endpoints + "/token", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
        body: new URLSearchParams({
          client_id: settings!.clientId, client_secret: settings!.clientSecret, redirect_uri: callback,
          grant_type: "authorization_code", code: req.query.code, code_verifier: verifier
        })
      });
      if (!response.ok) throw new Error();
      const token = await response.json() as { id_token?: string };
      const [header, payload, signature, extra] = (token.id_token ?? "").split(".");
      if (!header || !payload || !signature || extra !== undefined) throw new Error();
      const alg = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
      if (alg.alg !== "RS256" || typeof alg.kid !== "string") throw new Error();
      const certs = await fetch(endpoints + "/certs", { redirect: "error", signal: AbortSignal.timeout(10000) });
      if (!certs.ok) throw new Error();
      const jwks = await certs.json() as { keys: Array<crypto.JsonWebKey & { kid?: string; use?: string; alg?: string }> };
      const jwk = jwks.keys.find(k => k.kid === alg.kid && k.kty === "RSA" && (!k.use || k.use === "sig") && (!k.alg || k.alg === "RS256"));
      if (!jwk || !crypto.verify("RSA-SHA256", Buffer.from(header + "." + payload), crypto.createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(signature, "base64url"))) throw new Error();
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      const now = Math.floor(Date.now() / 1000);
      if (claims.iss !== base || !audiences.includes(settings!.clientId) ||
          ((audiences.length > 1 || claims.azp !== undefined) && claims.azp !== settings!.clientId) ||
          claims.nonce !== state || typeof claims.sub !== "string" || !claims.sub ||
          typeof claims.exp !== "number" || claims.exp <= now ||
          typeof claims.iat !== "number" || claims.iat > now + 60 ||
          (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf > now))) throw new Error();

      const identity = digest(base + "\n" + claims.sub);
      const accountName = typeof claims.preferred_username === "string"
        ? Array.from(claims.preferred_username.trim()).slice(0, 255).join("") || null
        : null;
      if (link && current) {
        try { await SolarisLink.create({ identity, discordId: current.userId, accountName }); }
        catch (error) {
          if (!(error instanceof UniqueConstraintError)) throw error;
          const existing = await SolarisLink.findByPk(identity);
          if (!existing || existing.discordId !== current.userId) return res.status(409).send("A Solaris ID or Discord account is already linked.");
          if (accountName && existing.accountName !== accountName) await existing.update({ accountName });
        }
        return res.type("html").send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Solaris ID linked • Cerberus</title><style>body{color-scheme:dark;background:#160a16;color:#f7eef5;font:1rem system-ui;margin:0}main{max-width:38rem;margin:12vh auto;padding:24px}a{color:#f0b4df}</style></head><body><main><h1>Solaris ID linked</h1><p>You can now sign in to Cerberus with Solaris ID or Discord.</p><a href="/dashboard/overview">Continue to dashboard</a></main></body></html>`);
      }
      const account = await SolarisLink.findByPk(identity);
      if (!account) return res.status(403).send("Sign in with Discord first and select Link Solaris ID in the dashboard.");
      if (accountName && account.accountName !== accountName) await account.update({ accountName });
      const guilds: DashboardSession["guilds"] = [];
      for (const guild of client.guilds.cache.values()) {
        const member = await guild.members.fetch({ user: account.discordId, force: true }).catch(() => null);
        if (member?.permissions.has(PermissionFlagsBits.Administrator)) {
          guilds.push({ id: guild.id, name: guild.name, permissions: member.permissions.bitfield.toString(), owner: guild.ownerId === member.id });
        }
      }
      const user = await client.users.fetch(account.discordId);
      await issueSession(req, res, { userId: user.id, username: user.username, guilds });
    } catch {
      res.status(503).send("Solaris ID sign-in failed. Please try again from the dashboard.");
    }
  });
}
