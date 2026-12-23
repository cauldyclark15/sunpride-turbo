import { mkdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { tx } from "@sunpride/db/client";
import { verifyDeviceProof } from "./devices.js";
import { conflict, forbidden, invalid, notFound } from "./errors.js";
import { filesDir, MAX_MEDIA_BYTES } from "./media.js";
import { isUuid, sha256Hex } from "./util.js";

/** Receipt references only. These never confer ordinary upload or attachment access.
 * @param {any} value @param {string} digest @returns {boolean} */
export function referencesPhoto(value, digest) {
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(
    ([key, v]) =>
      (/^(sha256|photoSha256|checksum)$/.test(key) && v === digest) ||
      referencesPhoto(v, digest),
  );
}
/** @param {any} env @param {string} path */
export const reviewFilePath = (env, path) =>
  isAbsolute(path) ? path : join(filesDir(env), path);

/** @param {import('./router.js').Router} router */
export function installSavedPhotoReceipt(router) {
  router.post(
    "/api/sync/saved-photo",
    async (c) => {
      if (c.body?.savedWork !== true || c.body.version !== 2) throw forbidden();
      await verifyDeviceProof(c);
      const { reviewId, sha256, base64 } = c.body;
      if (
        !isUuid(reviewId) ||
        typeof sha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(sha256) ||
        typeof base64 !== "string" ||
        base64.length > Math.ceil(MAX_MEDIA_BYTES / 3) * 4
      )
        throw invalid("Choose the saved picture");
      const bytes = Buffer.from(base64, "base64");
      if (
        !bytes.length ||
        bytes.length > MAX_MEDIA_BYTES ||
        bytes.toString("base64") !== base64 ||
        sha256Hex(bytes) !== sha256 ||
        bytes[0] !== 255 ||
        bytes[1] !== 216 ||
        bytes.at(-2) !== 255 ||
        bytes.at(-1) !== 217
      )
        throw invalid("The saved picture could not be read");
      await tx(c.db, async (t) => {
        const [r] =
          await t`select * from phone_work_reviews where id=${reviewId} and device_id=${c.device.id} for update`;
        if (!r || !referencesPhoto(r.operation, sha256)) throw notFound();
        const [prior] =
          await t`select 1 from phone_work_photos where review_id=${r.id} and sha256=${sha256}`;
        if (prior) return;
        await t`insert into phone_work_photos(review_id,sha256,bytes) values(${r.id},${sha256},${bytes})`;
      });
      return { version: 2, status: "received", sha256 };
    },
    { v2: true, maxBytes: Math.ceil(MAX_MEDIA_BYTES / 3) * 4 + 4096 },
  );
}

/** Create an ordinary stored file only inside office approval. Business handlers
 * still check owner, device, type, size, purpose and all normal attachment rules.
 * @param {any} t @param {any} r @param {any} f @param {any} env @param {string} owner @param {string} purpose @param {string} digest */
export async function reviewedBlob(t, r, f, env, owner, purpose, digest) {
  const [photo] =
    await t`select bytes from phone_work_photos where review_id=${r.id} and sha256=${digest}`;
  if (!photo)
    throw conflict("The picture has not arrived yet. Nothing was posted.");
  const path = join(digest.slice(0, 2), digest),
    full = reviewFilePath(env, path);
  await mkdir(join(filesDir(env), digest.slice(0, 2)), { recursive: true });
  await Bun.write(full, photo.bytes);
  const [file] =
    await t`insert into files(owner_id,purpose,sha256,mime,size,path,status,device_id,created_by,stored_at,upload_expires_at)
    values(${owner},${purpose},${digest},'image/jpeg',${photo.bytes.length},${path},'stored',${r.device_id},${f.user_id},now(),now())
    on conflict(created_by,purpose,owner_id,sha256) do update set path=excluded.path,status='stored',stored_at=coalesce(files.stored_at,excluded.stored_at) returning *`;
  if (file.device_id !== r.device_id)
    throw conflict("The picture belongs to another phone");
  return file.id;
}
