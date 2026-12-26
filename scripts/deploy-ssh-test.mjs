// Ephemeral loopback sshd on a disposable GitHub runner. No account or system key changes.
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { userInfo } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { command, Failed } from "./production-command.mjs";
import { parse } from "./deploy-gate.mjs";
async function wait(path) {
  for (let i = 0; i < 100; i++) {
    try {
      return (await readFile(path, "utf8")).trim();
    } catch {
      await delay(100);
    }
  }
  throw Error("SSH fixture timeout");
}
if (process.argv[2] === "--forced") {
  const request = parse(process.env.SSH_ORIGINAL_COMMAND);
  await writeFile(process.argv[3] + "/incoming", JSON.stringify(request), {
    flag: "wx",
  });
  await delay(120000);
}
export async function disconnect(dir, port, request, deploy) {
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.match(dir, /^\/tmp\/ndv42-[a-f0-9]+-[\w-]+$/);
  assert.match(process.execPath, /^\/[\w./-]+$/);
  const user = userInfo().username;
  for (const n of ["host", "client", "wrong"])
    await command("ssh-keygen", [
      "-q",
      "-N",
      "",
      "-t",
      "ed25519",
      "-f",
      dir + "/" + n,
    ]);
  const keys = await mkdtemp(userInfo().homedir + "/ndv42-");
  const publicKey = await readFile(dir + "/client.pub", "utf8");
  await writeFile(
    keys + "/authorized",
    'restrict,command="' +
      process.execPath +
      " " +
      import.meta.filename +
      " --forced " +
      dir +
      '" ' +
      publicKey,
    { mode: 0o600 },
  );
  const config = dir + "/sshd";
  await writeFile(
    config,
    [
      "ListenAddress 127.0.0.1",
      "Port " + port,
      "HostKey " + dir + "/host",
      "AuthorizedKeysFile " + keys + "/authorized",
      "PidFile " + dir + "/pid",
      "PermitRootLogin no",
      "AllowUsers " + user,
      "AuthenticationMethods publickey",
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
      "DisableForwarding yes",
      "PermitTTY no",
      "PermitUserRC no",
      "UsePAM yes",
      "",
    ].join("\n"),
  );
  await command("sudo", ["-n", "mkdir", "-p", "/run/sshd"]);
  await command("sudo", ["-n", "/usr/sbin/sshd", "-f", config]);
  const pid = await wait(dir + "/pid");
  assert.match(pid, /^\d+$/);
  const pin = async (n) =>
    writeFile(
      dir + "/known",
      "[127.0.0.1]:" + port + " " + (await readFile(dir + "/" + n + ".pub")),
    );
  const args = [
    "-F",
    "/dev/null",
    "-T",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "GlobalKnownHostsFile=/dev/null",
    "-o",
    "UserKnownHostsFile=" + dir + "/known",
    "-o",
    "IdentitiesOnly=yes",
    "-o",
    "BatchMode=yes",
    "-p",
    String(port),
    "-i",
    dir + "/client",
    user + "@127.0.0.1",
  ];
  let channel;
  try {
    await pin("wrong");
    await assert.rejects(command("ssh", [...args, "status"]), Failed);
    await pin("host");
    await assert.rejects(command("ssh", [...args, "status; id"]), Failed);
    channel = spawn(
      "ssh",
      [...args, request.mode + " " + request.target + " " + request.expected],
      { stdio: "ignore" },
    );
    const closed = once(channel, "close");
    const intent = JSON.parse(await wait(dir + "/incoming"));
    assert.deepEqual(intent, {
      mode: request.mode,
      target: request.target,
      expected: request.expected,
    });
    await deploy(intent, async () => {
      assert.ok(channel.kill("SIGKILL"));
      assert.equal((await closed)[1], "SIGKILL");
    });
  } finally {
    channel?.kill();
    await command("sudo", ["-n", "kill", "-TERM", pid]);
    await rm(keys, { recursive: true, force: true });
  }
}
