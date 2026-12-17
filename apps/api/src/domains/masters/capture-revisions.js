import { canonicalJson } from "../../core/util.js";
import { ApiError } from "../../core/errors.js";
import { ORG_LOCK } from "../org/identity.js";
import { uuid, integer } from "../org/model.js";
import { customerEditAccess } from "./customer-edit.js";
import {
  readCustomer,
  saveCustomer,
  requestCustomerApproval,
} from "./customers.js";

/** Include all canonical facts, not an HTTP timestamp, so an office edit or approval
 * cannot be overwritten by an old phone. @param {any} value */
export function customerCaptureFingerprint(value) {
  const { updatedAt, customerState, ...facts } = value;
  return new Bun.CryptoHasher("sha256")
    .update(canonicalJson(facts))
    .digest("hex");
}

/** The signed census writer already reauthorizes the current person and device.
 * Serial revisions are independent immutable operations, never edits of sent bytes.
 * @param {any} c @param {any} p @param {()=>Promise<any>} create @param {(id:string)=>Promise<void>} amend */
export async function captureRevision(c, p, create, amend) {
  // Older phones, and SP-0244 submissions that only close an office-visible draft.
  if (p.customerDraftId === undefined || p.draftRevision === undefined) {
    const result = await create();
    if (p.submitForApproval === true)
      await requestCustomerApproval(c, result.entityId, {
        allowMissingLocation: true,
      });
    return result;
  }
  const id = uuid(p.customerDraftId);
  const revision = integer(p.draftRevision, 1, 1000000);
  // SP-0244: once saved as a customer, the same phone draft leaves the office Drafts list.
  const { submittedCustomerDraft } = await import("./customer-drafts.js");
  await submittedCustomerDraft(c, p.customerDraftId);
  await c.db`select pg_advisory_xact_lock(${ORG_LOCK})`;
  await c.db`select pg_advisory_xact_lock(4310420)`;
  const [prior] =
    await c.db`select * from customer_capture_revisions where profile_id=${c.actor.profileId} and draft_id=${id} for update`;
  let result;
  if (!prior) {
    if (revision !== 1)
      throw new ApiError(
        "conflict",
        409,
        "Reopen this customer before saving again.",
      );
    if (p.existingCustomerId !== undefined) {
      const outletId = uuid(p.existingCustomerId);
      await customerEditAccess(c, outletId, true);
      const customer = await readCustomer(c.db, outletId);
      if (p.expectedUpdatedAt !== customer.updatedAt)
        throw new ApiError(
          "conflict",
          409,
          "This customer changed. Reopen it before saving again.",
        );
      await amend(outletId);
      const input = { ...p.customer };
      if (input.shipTos?.length === 1 && customer.shipTos.length > 1)
        input.shipTos = [...input.shipTos, ...customer.shipTos.slice(1)];
      await saveCustomer(
        c,
        { customer: input },
        { outletId, fieldCapture: true },
      );
      result = { entityId: outletId, eventIds: [] };
    } else result = await create();
  } else {
    // Authorization precedes every revision/replay check.
    await customerEditAccess(c, prior.outlet_id, true);
    const customer = await readCustomer(c.db, prior.outlet_id);
    if (
      revision !== prior.revision + 1 ||
      customerCaptureFingerprint(customer) !== prior.customer_hash
    )
      throw new ApiError(
        "conflict",
        409,
        "The office changed this customer. Your phone copy is kept for review.",
      );
    await amend(prior.outlet_id);
    const input = { ...p.customer };
    if (input.shipTos?.length === 1 && customer.shipTos.length > 1)
      input.shipTos = [...input.shipTos, ...customer.shipTos.slice(1)];
    await saveCustomer(
      c,
      { customer: input },
      { outletId: prior.outlet_id, fieldCapture: true },
    );
    result = { entityId: prior.outlet_id, eventIds: [] };
  }
  if (p.submitForApproval === true)
    await requestCustomerApproval(c, result.entityId, {
      allowMissingLocation: true,
    });
  const customer = await readCustomer(c.db, result.entityId);
  await c.db`insert into customer_capture_revisions(profile_id,draft_id,outlet_id,revision,customer_hash)
    values(${c.actor.profileId},${id},${result.entityId},${revision},${customerCaptureFingerprint(customer)})
    on conflict(profile_id,draft_id) do update set revision=excluded.revision,customer_hash=excluded.customer_hash`;
  c.publish("outlets");
  c.publish("masters");
  return result;
}
