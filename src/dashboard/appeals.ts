import crypto from "node:crypto";
import { Express, Request, RequestHandler } from "express";
import { ChannelType, Client, DiscordAPIError, escapeMarkdown, Guild, GuildBasedChannel, PermissionFlagsBits } from "discord.js";
import { UniqueConstraintError } from "sequelize";
import { BanAppealSettings, BanAppealSubmission } from "../database/models/BanAppeal";
import { sequelize } from "../database";
import { config } from "../config";
import { DashboardSession } from "./auth";

const defaultQuestions = ["Why are you appealing your ban?", "What would you do differently if unbanned?"];
const snowflake = /^\d{17,20}$/;

function isReviewChannel(channel: GuildBasedChannel | null, guild: Guild) {
  return channel && (channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement) &&
    !channel.permissionsFor(guild.roles.everyone).has(PermissionFlagsBits.ViewChannel) ? channel : null;
}

export function registerAppealRoutes(app: Express, client: Client, admin: RequestHandler) {
  const origin = new URL(config.dashboard.publicUrl).origin;
  const session = (req: Request) => req.res?.locals.dashboardSession as DashboardSession | undefined;
  const allowedWrite = (req: Request) => req.get("origin") === origin && req.is("application/json");

  app.get("/api/guild/:guildId/appeal-settings", admin, async (req, res) => {
    const guild = client.guilds.cache.get(String(req.params.guildId))!;
    const [settings, channels, bot] = await Promise.all([
      BanAppealSettings.findByPk(guild.id), guild.channels.fetch(), guild.members.fetchMe()
    ]);
    res.json({
      enabled: settings?.enabled ?? false,
      channelId: settings?.channelId ?? "",
      instructions: settings?.instructions ?? "",
      questions: settings?.questions ?? defaultQuestions,
      channels: [...channels.values()].filter(channel => channel !== null).map(channel => {
        const supported = channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement;
        const reason = !supported ? "Requires a text or announcement channel"
          : !isReviewChannel(channel, guild) ? "Visible to @everyone"
          : !channel.permissionsFor(bot).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
            ? "Missing Cerberus permissions" : null;
        const name = channel.name === "___hidden___" ? "Hidden channel (" + channel.id + ")" : channel.name;
        return { id: channel.id, name, reason };
      })
    });
  });

  app.put("/api/guild/:guildId/appeal-settings", admin, async (req, res) => {
    if (!allowedWrite(req)) return res.sendStatus(403);
    const guild = client.guilds.cache.get(String(req.params.guildId))!;
    const { enabled, channelId, instructions, questions } = req.body ?? {};
    if (typeof enabled !== "boolean" || typeof channelId !== "string" ||
        (channelId !== "" && !snowflake.test(channelId)) ||
        typeof instructions !== "string" || instructions.length > 1600 ||
        !Array.isArray(questions) || questions.length < 1 || questions.length > 5 ||
        !questions.every(q => typeof q === "string" && q.trim() && q.trim().length <= 100)) {
      return res.status(400).json({ error: "Enter one to five questions of up to 100 characters each and instructions of up to 1,600 characters." });
    }
    if (enabled) {
      const channel = snowflake.test(channelId) && isReviewChannel(await guild.channels.fetch(channelId).catch(() => null), guild);
      const bot = await guild.members.fetchMe();
      if (!channel || !channel.permissionsFor(bot).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
        return res.status(400).json({ error: "Choose a private review channel where Cerberus can view the channel, send messages and embed links." });
      }
    }
    await BanAppealSettings.upsert({ guildId: guild.id, enabled, channelId: channelId || null, instructions: instructions.trim(), questions: questions.map(q => q.trim()) });
    return res.json({ ok: true });
  });

  app.get("/api/appeals/:guildId", async (req, res) => {
    if (!session(req)) return res.sendStatus(401);
    res.setHeader("Cache-Control", "no-store");
    const guild = client.guilds.cache.get(String(req.params.guildId));
    const settings = guild && await BanAppealSettings.findByPk(guild.id);
    if (!guild || !settings || !settings.enabled || !settings.channelId) {
      return res.status(404).json({ error: "This server is not accepting appeals." });
    }
    return res.json({ server: guild.name, questions: settings.questions, instructions: settings.instructions });
  });

  app.post("/api/appeals/:guildId", async (req, res) => {
    const user = session(req);
    if (!user) return res.sendStatus(401);
    if (!allowedWrite(req)) return res.sendStatus(403);
    const guild = client.guilds.cache.get(String(req.params.guildId));
    const settings = guild && await BanAppealSettings.findByPk(guild.id);
    if (!guild || !settings || !settings.enabled || !settings.channelId) {
      return res.status(404).json({ error: "This server is not accepting appeals." });
    }
    const { answers, questions } = req.body ?? {};
    if (JSON.stringify(questions) !== JSON.stringify(settings.questions)) {
      return res.status(409).json({ error: "The form changed. Reload the page to see the new questions." });
    }
    if (!Array.isArray(answers) || answers.length !== settings.questions.length ||
        !answers.every(answer => typeof answer === "string" && answer.trim() && answer.length <= 500)) {
      return res.status(400).json({ error: "Answer every question in 500 characters or fewer." });
    }
    try {
      await guild.bans.fetch({ user: user.userId, force: true, cache: false });
    } catch (error) {
      if (error instanceof DiscordAPIError && error.code === 10026) {
        return res.status(403).json({ error: "Only an account currently banned in this server can submit an appeal." });
      }
      return res.status(503).json({ error: "Cerberus could not check your ban. Contact the server staff or try again later." });
    }
    const id = crypto.createHash("sha256").update([guild.id, user.userId, Math.floor(Date.now() / 86400000)].join(":")).digest("hex");
    const fields = settings.questions.map((question, index) => ({ name: escapeMarkdown(question), value: escapeMarkdown(answers[index].trim()) }));
    try {
      const channel = isReviewChannel(await guild.channels.fetch(settings.channelId, { force: true }), guild);
      const bot = await guild.members.fetchMe();
      if (!channel || !channel.permissionsFor(bot).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
        return res.status(503).json({ error: "The appeal review channel is unavailable. Try again later." });
      }
      await sequelize.transaction(async transaction => {
        const submission = await BanAppealSubmission.create({ id, userId: user.userId, guildId: guild.id, answers: settings.questions.map((question, index) => ({ question, answer: answers[index].trim() })) }, { transaction });
        const message = await channel.send({
          embeds: [{ title: "Ban appeal", description: "Discord user ID: " + user.userId, fields }],
          allowedMentions: { parse: [] }, nonce: id.slice(0, 24), enforceNonce: true
        });
        await submission.update({ messageId: message.id }, { transaction });
      });
      return res.status(201).json({ ok: true });
    } catch (error) {
      if (error instanceof UniqueConstraintError) return res.status(409).json({ error: "You already submitted an appeal to this server today." });
      console.error("Ban appeal delivery failed", { guildId: guild.id, errorType: error instanceof Error ? error.name : "Unknown" });
      return res.status(503).json({ error: "Cerberus could not deliver your appeal. Try again later." });
    }
  });
}
