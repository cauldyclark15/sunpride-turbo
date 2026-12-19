// Opt-in SP-0376 USB proof. Standard tests never wait for a device.
import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";

export const deviceProofDir = process.env.SP376_DEVICE_PROOF_DIR;
if (
  deviceProofDir &&
  (process.env.SP_LANE !== "sp376" || process.env.SP_TEST_PORT !== "5030")
)
  throw new Error("Device proof requires SP-0376 and its reserved API port");

/** Publish only throwaway sample credentials, privately, for adb stdin transfer.
 * @param {string} role @param {string} weekId @param {string} password */
export async function inviteDevice(role, weekId, password) {
  if (!deviceProofDir) return;
  await mkdir(deviceProofDir, { recursive: true, mode: 0o700 });
  const path = join(deviceProofDir, `${role}.json`);
  await Bun.write(
    path,
    JSON.stringify({
      origin: "http://127.0.0.1:5030",
      role,
      weekId,
      email: `${role}@example.test`,
      password,
      productCode: "SAMPLE-JOURNEY",
    }),
  );
  await chmod(path, 0o600);
  console.log(`SP-0376 awaiting authenticated ${role} phone count`);
}

/** Device latency is opt-in; normal gate deadlines and assertions are unchanged.
 * @param {() => Promise<boolean>} ready */
export async function waitForDevice(ready) {
  const until = Date.now() + 540_000;
  while (!(await ready())) {
    if (Date.now() > until)
      throw new Error("Authenticated phone count did not arrive");
    await Bun.sleep(250);
  }
}

export const deviceProofTimeout = deviceProofDir ? 600_000 : 5_000;
