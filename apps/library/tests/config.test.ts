import { describe, expect, test } from "vitest";
import { loadConfig } from "../src/config";

const REQUIRED = {
  OWNER_PHONE: "51999999999",
};

describe("loadConfig", () => {
  test("defaults to SQLite, local photos dir, ! prefix and loopback notify server", () => {
    const config = loadConfig(REQUIRED);

    expect(config).toMatchObject({
      COMMAND_PREFIX: "!",
      DB_PATH: "./data/library.sqlite",
      PHOTOS_DIR: "./data/library-photos",
      BAILEYS_AUTH_DIR: ".baileys_auth",
      HTTP_HOST: "127.0.0.1",
      HTTP_PORT: 6000,
      LOG_LEVEL: "info",
      NODE_ENV: "production",
    });
  });

  test("reads every optional value it is given", () => {
    const config = loadConfig({
      ...REQUIRED,
      COMMAND_PREFIX: "#",
      DB_PATH: "/tmp/library.sqlite",
      PHOTOS_DIR: "/tmp/library-photos",
      HTTP_HOST: "0.0.0.0",
      HTTP_PORT: "7000",
      NOTIFY_TOKEN: "secret-token",
      LOG_LEVEL: "debug",
    });

    expect(config).toMatchObject({
      COMMAND_PREFIX: "#",
      DB_PATH: "/tmp/library.sqlite",
      PHOTOS_DIR: "/tmp/library-photos",
      HTTP_HOST: "0.0.0.0",
      HTTP_PORT: 7000,
      NOTIFY_TOKEN: "secret-token",
      LOG_LEVEL: "debug",
    });
  });

  test("requires OWNER_PHONE", () => {
    expect(() => loadConfig({})).toThrow("OWNER_PHONE");
  });

  test.each([
    ["OWNER_PHONE", "+51 999 999 999"],
    ["HTTP_PORT", "70000"],
    ["COMMAND_PREFIX", ""],
  ])("rejects an invalid %s", (name, value) => {
    expect(() => loadConfig({ ...REQUIRED, [name]: value })).toThrow(name);
  });
});
