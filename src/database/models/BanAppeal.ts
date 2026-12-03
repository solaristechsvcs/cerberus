import { DataTypes, Model } from "sequelize";
import { sequelize } from "../index";

export class BanAppealSettings extends Model {
  declare guildId: string;
  declare enabled: boolean;
  declare channelId: string | null;
  declare instructions: string;
  declare questions: string[];
}

BanAppealSettings.init({
  guildId: { type: DataTypes.STRING(20), primaryKey: true },
  enabled: { type: DataTypes.BOOLEAN, allowNull: false },
  channelId: { type: DataTypes.STRING(20), allowNull: true },
  instructions: { type: DataTypes.TEXT, allowNull: false },
  questions: { type: DataTypes.JSON, allowNull: false }
}, { sequelize, tableName: "ban_appeal_settings" });

export class BanAppealSubmission extends Model {}
BanAppealSubmission.init({
  id: { type: DataTypes.STRING(64), primaryKey: true },
  guildId: { type: DataTypes.STRING(20), allowNull: false },
  userId: { type: DataTypes.STRING(20), allowNull: false },
  answers: { type: DataTypes.JSON, allowNull: false },
  messageId: { type: DataTypes.STRING(20), allowNull: true }
}, { sequelize, tableName: "ban_appeal_submissions" });
