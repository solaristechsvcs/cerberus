import "./models/BanAppeal";
import { migrateSolarisLinkAccountName } from "../dashboard/solarisId";
import { connectDatabase, sequelize } from "./index";
import "../dashboard/authStore";
import "./models/Warning";
import "./models/ModerationCase";
import "./models/GuildSettings";
import "./models/UserNote";
import "./models/SuggestionSettings";
import "./models/SuggestionPanel";
import "./models/Suggestion";
import "./models/Poll";
import "./models/LiveMonitor";

async function main(): Promise<void> {
  await connectDatabase();
  await sequelize.sync();
  await migrateSolarisLinkAccountName();
  console.log("Database schema is ready.");
  await sequelize.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
