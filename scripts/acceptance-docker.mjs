import { homedir } from "node:os";
import { stat } from "node:fs/promises";
import { join } from "node:path";

export async function localDocker(
  input,
  execute,
  platform = process.platform,
  check = stat,
) {
  const vars = Object.fromEntries(
    Object.entries(input).map(([k, v]) => [k.toUpperCase(), v]),
  );
  const env = Object.fromEntries(
    Object.entries(input).filter(
      ([k]) => !/^(COMPOSE_|BUILDKIT|BUILDX_|DOCKER_)/i.test(k),
    ),
  );
  if (vars.DOCKER_CONFIG) env.DOCKER_CONFIG = vars.DOCKER_CONFIG;
  if (
    vars.BUILDKIT_HOST ||
    vars.BUILDX_CONFIG ||
    [vars.BUILDX_BUILDER, vars.COMPOSE_BUILDER].some(
      (v) => v && v !== "default",
    )
  )
    throw Error("Remote or custom builders are disabled");
  const name = vars.DOCKER_CONTEXT;
  let endpoint = vars.DOCKER_HOST;
  if (name || !endpoint) {
    const context = name || (await execute(["context", "show"], env));
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(context))
      throw Error("Invalid Docker context");
    endpoint = await execute(
      ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}", context],
      env,
    ).catch(() => {
      throw Error("Unknown Docker context");
    });
    if (name === "default" && vars.DOCKER_HOST && vars.DOCKER_HOST !== endpoint)
      throw Error("Conflicting Docker default endpoint");
  }
  if (platform === "win32") {
    if (
      !/^npipe:\/\/\/\/\.\/pipe\/(docker_engine|dockerDesktopLinuxEngine)$/i.test(
        endpoint,
      )
    )
      throw Error("Expected local Docker Desktop pipe");
  } else {
    const sockets = [
      "/var/run/docker.sock",
      "/run/docker.sock",
      join(homedir(), ".docker/desktop/docker.sock"),
      "/run/user/" + process.getuid?.() + "/docker.sock",
    ];
    if (
      !sockets.some((path) => "unix://" + path === endpoint) ||
      !(await check(endpoint.slice(7))).isSocket()
    )
      throw Error("Expected local Docker Unix socket");
  }
  Object.assign(env, {
    DOCKER_HOST: endpoint,
    BUILDX_BUILDER: "default",
    DOCKER_BUILDKIT: "1",
    COMPOSE_BAKE: "false",
    COMPOSE_DISABLE_ENV_FILE: "1",
  });
  const cli = (args, lines) =>
    execute(["--host", endpoint, ...args], env, lines);
  const info = async () => {
    const id = await cli(["info", "--format", "{{.OSType}} {{.ID}}"]).catch(
      () => {
        throw Error("Local Docker daemon unavailable. Start the Linux engine.");
      },
    );
    if (!/^linux [a-z0-9:-]+$/i.test(id))
      throw Error("Cannot identify local Linux engine");
    return id;
  };
  const id = await info();
  if (
    (await cli(["buildx", "inspect", "default", "--format", "{{.Driver}}"])) !==
    "docker"
  )
    throw Error("Require the built-in Docker builder");
  return async (args, lines) => {
    if ((await info()) !== id)
      throw Error("Docker daemon changed. Refusing operation.");
    return cli(args, lines);
  };
}

export async function owned(docker, id) {
  for (const type of ["container", "volume", "network"]) {
    const ids = await docker([
      type,
      "ls",
      ...(type === "container" ? ["-a"] : []),
      "-q",
      "--filter",
      "label=com.docker.compose.project=" + id,
    ]);
    if (!ids) continue;
    const key = type === "container" ? ".Config.Labels" : ".Labels";
    const owners = await docker([
      type,
      "inspect",
      "--format",
      "{{index " + key + ' "ndv.acceptance"}}',
      ...ids.split(/\s+/),
    ]);
    if (
      owners.split(/\s+/).length !== ids.split(/\s+/).length ||
      owners.split(/\s+/).some((v) => v !== id)
    )
      throw Error("Foreign Compose resource");
  }
}
