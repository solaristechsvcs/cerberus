import {
  ApplicationIntegrationType, ChannelType, ChatInputCommandInteraction, EmbedBuilder,
  Guild, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder
} from "discord.js";

export const embedCommands = [new SlashCommandBuilder()
  .setName("embed").setDescription("Build and publish a custom embed")
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addChannelOption(o => o.setName("channel").setDescription("Destination").setRequired(true)
    .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
  .addStringOption(o => o.setName("description").setDescription("Embed body").setRequired(true).setMaxLength(4000))
  .addStringOption(o => o.setName("title").setDescription("Embed title").setMaxLength(256))
  .addStringOption(o => o.setName("color").setDescription("Hex color, for example #9146ff").setMaxLength(7))
  .addStringOption(o => o.setName("image").setDescription("Image URL").setMaxLength(2000))
  .addStringOption(o => o.setName("footer").setDescription("Footer text").setMaxLength(1000))
];

export async function publishEmbed(guild: Guild, channelId: string, input: Record<string, unknown>) {
  const fields = [
    ["description", 4000], ["title", 256], ["color", 7], ["image", 2000], ["footer", 1000]
  ] as const;
  const values = new Map<string, string>();
  for (const [key, limit] of fields) {
    const value = input[key] ?? "";
    if (typeof value !== "string" || value.length > limit) throw new Error(`Invalid ${key} (maximum ${limit} characters).`);
    values.set(key, value.trim());
  }
  const description = values.get("description")!;
  const title = values.get("title")!;
  const color = values.get("color")!;
  const image = values.get("image")!;
  const footer = values.get("footer")!;
  if (!description) throw new Error("Enter an embed description.");
  if (color && !/^#?[0-9a-f]{6}$/i.test(color)) throw new Error("Enter a six-digit hex color.");
  if (image) {
    const url = URL.canParse(image) ? new URL(image) : null;
    if (!url || url.protocol !== "https:" || url.username || url.password) throw new Error("Enter a public HTTPS image URL.");
  }
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("Select a destination channel.");
  const channel = await guild.channels.fetch(channelId);
  if (!channel || (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)) throw new Error("Select a text or announcement channel.");
  const bot = await guild.members.fetchMe();
  if (!channel.permissionsFor(bot).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
    throw new Error("Cerberus needs View Channel, Send Messages and Embed Links in that channel.");
  }
  const embed = new EmbedBuilder().setDescription(description);
  if (title) embed.setTitle(title);
  if (color) embed.setColor(parseInt(color.replace(/^#/, ""), 16));
  if (image) embed.setImage(image);
  if (footer) embed.setFooter({ text: footer });
  return channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
}

export async function handleEmbedCommand(interaction: ChatInputCommandInteraction) {
  const guild = interaction.guild;
  if (!guild || !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await interaction.reply({ content: "Administrator access required.", flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const values = Object.fromEntries(["description", "title", "color", "image", "footer"]
      .map(key => [key, interaction.options.getString(key)]));
    const message = await publishEmbed(guild, interaction.options.getChannel("channel", true).id, values);
    await interaction.editReply(`Embed published: ${message.url}`);
  } catch (error) {
    await interaction.editReply(error instanceof Error ? error.message : "Could not publish embed.");
  }
}
