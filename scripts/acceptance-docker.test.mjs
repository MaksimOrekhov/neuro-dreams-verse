import test from "node:test";
import assert from "node:assert/strict";
import { localDocker, owned } from "./acceptance-docker.mjs";
const socket = "unix:///var/run/docker.sock";
const pipe = "npipe:////./pipe/dockerDesktopLinuxEngine";
function mock() {
  const state = {
    endpoint: socket,
    driver: "docker",
    daemon: "linux abc",
    calls: [],
  };
  state.execute = async (args, env) => {
    state.calls.push(args);
    if (args[0] === "context") {
      if (args[1] === "show") return "desktop-linux";
      if (args.at(-1) === "missing") throw Error();
      return state.endpoint;
    }
    assert.equal(args[0], "--host");
    assert.equal(args[1], env.DOCKER_HOST);
    assert.equal(env.DOCKER_CONTEXT, undefined);
    assert.equal(env.COMPOSE_FILE, undefined);
    assert.equal(env.BUILDX_BUILDER, "default");
    if (args[2] === "info") {
      if (!state.daemon) throw Error();
      return state.daemon;
    }
    if (args[2] === "buildx")
      return "Driver: docker".replace("docker", state.driver);
    return args[1];
  };
  state.open = (env = {}, os = "linux") =>
    localDocker(env, state.execute, os, async () => ({ isSocket: () => true }));
  return state;
}
for (const [name, endpoint, os] of [
  ["unix", socket, "linux"],
  ["pipe", "npipe:////./pipe/docker_engine", "win32"],
  ["Desktop", pipe, "win32"],
])
  test(name, async () => {
    const m = mock();
    m.endpoint = endpoint;
    const cli = await m.open(
      { COMPOSE_FILE: "remote.yml", COMPOSE_BAKE: "true" },
      os,
    );
    m.endpoint = "ssh://invalid";
    assert.equal(await cli(["compose", "up"]), endpoint);
    m.daemon = "linux def";
    await assert.rejects(cli(["compose", "down"]), /changed/);
  });
for (const [name, env, endpoint] of [
  ["ssh", { DOCKER_CONTEXT: "ssh" }, "ssh://invalid"],
  ["tcp", { DOCKER_HOST: "tcp://invalid" }],
  ["priority", { DOCKER_CONTEXT: "ssh", DOCKER_HOST: socket }, "ssh://invalid"],
  ["unknown", { DOCKER_CONTEXT: "missing" }],
  ["remote pipe", { DOCKER_HOST: "npipe:////invalid/pipe/docker_engine" }],
  ["builder", { BUILDX_BUILDER: "remote" }],
  ["buildkit", { BUILDKIT_HOST: "tcp://invalid" }],
  ["compose builder", { COMPOSE_BUILDER: "remote" }],
])
  test(name, async () => {
    const m = mock();
    if (endpoint) m.endpoint = endpoint;
    await assert.rejects(
      m.open(env, name === "remote pipe" ? "win32" : "linux"),
    );
    assert.ok(m.calls.every((c) => c[0] === "context"));
  });
test("unavailable engine and wrong driver", async () => {
  const m = mock();
  m.daemon = "";
  await assert.rejects(m.open(), /unavailable/);
  m.daemon = "linux abc";
  m.driver = "remote";
  await assert.rejects(m.open(), /builder/);
});
for (const kind of ["container", "volume", "network"])
  test("foreign " + kind, async () => {
    await assert.rejects(
      owned(async ([resource, op]) => {
        assert.ok(["ls", "inspect"].includes(op));
        if (resource !== kind) return "";
        return op === "ls" ? "found" : "foreign";
      }, "mine"),
      /Foreign/,
    );
  });
