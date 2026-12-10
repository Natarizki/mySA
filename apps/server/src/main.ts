/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * mySA! server entry point.
 *
 *   bun run dev -- --port 7777 --gamemode Freeroam --compat 0.3.7,0.3.DL
 */
import { DEFAULT_PROFILES, parseProfileList, type ProfileId } from "@mysa/samp-compat";
import { Server } from "@mysa/server";

interface Args {
  port: number;
  hostname: string;
  gamemode: string;
  language: string;
  maxPlayers: number;
  rcon?: string;
  profiles: ProfileId[];
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = {
    port: 7777,
    hostname: "mySA!",
    gamemode: "Freeroam",
    language: "English",
    maxPlayers: 100,
    profiles: [...DEFAULT_PROFILES],
  };

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    const value = argv[i + 1];
    const take = (): string => {
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`${flag} requires a value`);
      }
      i++;
      return value;
    };

    switch (flag) {
      case "--port":
        args.port = Number(take());
        break;
      case "--hostname":
        args.hostname = take();
        break;
      case "--gamemode":
        args.gamemode = take();
        break;
      case "--language":
        args.language = take();
        break;
      case "--max-players":
        args.maxPlayers = Number(take());
        break;
      case "--rcon":
        args.rcon = take();
        break;
      case "--compat":
        args.profiles = parseProfileList(take());
        break;
      default:
        throw new Error(`unknown flag: ${flag}`);
    }
  }

  if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) {
    throw new Error(`bad port: ${args.port}`);
  }
  return args;
}

const args = parseArgs(Bun.argv.slice(2));
const server = await Server.start({
  port: args.port,
  hostname: args.hostname,
  gamemode: args.gamemode,
  language: args.language,
  maxPlayers: args.maxPlayers,
  motd: `${args.hostname} | ${args.gamemode}`,
  ...(args.rcon === undefined ? {} : { rconPassword: args.rcon }),
});

server.startTicking();

console.log(`
  mySA! 0.0.0
  listening  ${server.host.link.local}
  profiles   ${args.profiles.join(", ")}
  gamemode   ${args.gamemode} (${args.maxPlayers} slots)
  query      SAMP i/c/r/p on the same port
  rcon       ${args.rcon === undefined ? "disabled" : "enabled"}
`);

const shutdown = async (): Promise<void> => {
  console.log("\nshutting down…");
  await server.stop();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
