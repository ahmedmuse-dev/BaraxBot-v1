import "dotenv/config";
import * as APP from "./src/engine.js";
import * as telegram from "./src/telegram.js";
import * as webapp from "./src/webapp.js";
import * as news from "./src/news.js";

function main(): void {
  APP.recoverInterrupted();

  void APP.scanLoop();
  void APP.closeMonitorLoop();
  void APP.reconcileOrdersLoop();

  if (APP.TELEGRAM_BOT_TOKEN) {
    void telegram.pollLoop();
    void news.newsAlertLoop();
  } else {
    APP.log.warning("TELEGRAM_BOT_TOKEN not set — notifications disabled");
  }

  const port = Number(process.env.PORT || "3000") || 3000;
  webapp.serve(port);
}

main();
