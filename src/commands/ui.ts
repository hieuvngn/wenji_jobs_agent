import { ConfigError } from "../errors";
import { startUiServer, type StartedUiServer } from "../ui/server";
import { flagBool, flagInt, type CliContext, type ParsedFlags } from "./common";

export type UiOverrides = {
  homeDir?: string;
};

/**
 * Start the standalone local web interface. The server binds to 127.0.0.1,
 * prints a one-time tokenised URL (opened in the browser unless --no-open),
 * and keeps running until Ctrl+C / SIGTERM.
 */
export async function uiCommand(ctx: CliContext, flags: ParsedFlags, overrides: UiOverrides = {}): Promise<number> {
  void ctx;
  const portFlag = flagInt(flags, "port");
  const envPort = process.env.JOB_AGENT_UI_PORT ? Number(process.env.JOB_AGENT_UI_PORT) : undefined;
  const port = portFlag ?? envPort ?? 4310;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new ConfigError("Option --port must be an integer between 0 and 65535.");
  }
  const openBrowser = !flagBool(flags, "no-open");
  let started: StartedUiServer;
  try {
    started = await startUiServer({
      port,
      openBrowser,
      configOverrides: {
        ...(overrides.homeDir ? { homeDir: overrides.homeDir } : {}),
      },
    });
  } catch (error) {
    throw new ConfigError(`Không thể khởi động giao diện: ${(error as Error).message}`);
  }

  console.log("Personal AI Job Application Tool — giao diện desktop cục bộ");
  console.log(`Đang chạy tại: ${started.url}`);
  console.log("Nếu trình duyệt không tự mở, sao chép URL trên vào trình duyệt.");
  console.log("Nhấn Ctrl+C để dừng giao diện.");

  await new Promise<void>((resolve) => {
    let stopping = false;
    const stop = () => {
      if (stopping) {
        process.exit(130);
      }
      stopping = true;
      console.log("\nĐang dừng giao diện...");
      void started.close().finally(() => resolve());
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return 0;
}
