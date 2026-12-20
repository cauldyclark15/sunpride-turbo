import { expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { stockRequestFixture } from "./stock-request-fixture.js";
import { install as org } from "../src/domains/org/index.js";

test("SP-0377 invitation withdrawal is audited against the withdrawn invitation, not the operator", async () => {
  const h = await startHarness({ installers: [org] });
  try {
    const f = await stockRequestFixture(h);
    const [invitation] =
      await h.db`insert into access_invitations(email,role,org_unit_id,status,invited_by,invited_at,accepted_at,profile_id)
      values('seller@stock.example.test','sales',${f.unit},'accepted',${f.people.owner.user},now(),now(),${f.people.seller.id}) returning id`;
    const requestKey = crypto.randomUUID();
    const withdraw = () =>
      h.fetch("/api/v1/people/revoke", {
        method: "POST",
        headers: {
          cookie: f.people.owner.cookie,
          "content-type": "application/json",
          "idempotency-key": requestKey,
        },
        body: JSON.stringify({ invitationId: invitation.id }),
      });
    expect((await withdraw()).status).toBe(200);
    const audits =
      await h.db`select subject,entity_type,entity_id from audit_logs where action='people.revoke'`;
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      subject: f.people.owner.user,
      entity_type: "people",
      entity_id: invitation.id,
    });
    expect(
      (
        await h.db`select status from profiles where id=${f.people.seller.id}`
      )[0].status,
    ).toBe("disabled");
    expect(
      (
        await h.db`select status from access_invitations where id=${invitation.id}`
      )[0].status,
    ).toBe("revoked");
    expect(
      (
        await h.db`select count(*)::int n from sessions where user_id=${f.people.seller.user} and revoked_at is null`
      )[0].n,
    ).toBe(0);
    expect((await withdraw()).status).toBe(200);
    expect(
      (
        await h.db`select count(*)::int n from audit_logs where action='people.revoke' and entity_id=${invitation.id}`
      )[0].n,
    ).toBe(1);
  } finally {
    await h.close();
  }
}, 30000);
