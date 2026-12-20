import { expect, test } from "bun:test";
import { loadCustomerReference } from "@sunpride/db/customer-reference";
import { loadPhGeography } from "@sunpride/db/ph-geography";
import { createUser, profileStore, startHarness } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as masters } from "../src/domains/masters/index.js";

test("SP-0386 approval removes a retained provisional customer from the waiting list", async () => {
  const h = await startHarness({ installers: [org, masters] });
  try {
    await loadCustomerReference(h.db);
    await loadPhGeography(h.db);
    const unit = crypto.randomUUID();
    await h.db`insert into org_units(id,organization_id,code,name,type_code,status,effective_from)
      values(${unit},'sunpride','SAMPLE-SP386','Sample office','national','active',now()-interval '1 day')`;
    const profiles = profileStore(h);
    const password = crypto.randomUUID();
    /** @type {Record<string, string>} */
    const cookies = {};
    for (const role of ["admin", "manager"]) {
      const email = `${role}@sp386.test`;
      const userId = await createUser(h, email, password);
      const p = profiles.set(userId, {
        role,
        orgUnitId: unit,
        name: `Sample ${role}`,
      });
      await h.db`insert into profiles(id,user_id,auth_subject,name,email,role,status,org_unit_id)
        values(${p.id},${userId},${userId},${p.name},${email},${role},'active',${unit})`;
      await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason)
        values(${p.id},${unit},${role},now()-interval '1 day','SAMPLE-SP386','Sample office proof')`;
      const login = await h.fetch("/api/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      expect(login.status).toBe(200);
      cookies[role] = (login.headers.get("set-cookie") ?? "").split(";")[0];
    }
    /** @param {string} role @param {string} path @param {any} [body] @param {string} [key] */
    const call = async (role, path, body, key) => {
      const response = await h.fetch(path, {
        method: body ? "POST" : "GET",
        headers: {
          cookie: cookies[role],
          "content-type": "application/json",
          ...(key ? { "idempotency-key": key } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const result = await response.json();
      expect(response.status, JSON.stringify(result)).toBe(200);
      return result;
    };
    const made = await call("admin", "/api/v1/customers", {
      custodianOrgUnitId: unit,
      customer: {
        registeredName: "Sample approval store",
        customerName: "Sample Owner",
        firstName: "Sample",
        lastName: "Owner",
        mobileNo: "09000000386",
        taxClassificationCode: "1",
        regionCode: "0700000000",
        provinceCode: "0702200000",
        municipalityCode: "0730600000",
        barangayCode: "0730600003",
        houseNo: "386",
        street1: "Sample Street",
        latitude: 10.3312,
        longitude: 123.9056,
        salesOrgCode: "1000",
        salesOfficeCode: "100",
        distributionChannelCode: "20",
        customerGroup1Code: "FRT",
        customerGroup2Code: null,
        customerGroupCode: "74",
        typeOfBusiness: "Sole Proprietor",
        paymentTermsCode: "0003",
        pricingProcedureCode: "2",
        deliveringPlantCode: "1000",
        shipTos: [{ sameAsCustomer: true, contactPerson: "Sample Owner" }],
      },
    });
    expect(made.status).toBe("prospect");
    // Retained records can have the old provisional marker but no pending enrolment.
    await h.db`update outlets set enrolment_status='provisional' where id=${made.id}`;
    expect(
      (
        await call(
          "manager",
          "/api/v1/customers?awaitingApproval=true&limit=1&offset=0",
        )
      ).total,
    ).toBe(1);
    const key = crypto.randomUUID();
    const approved = await call(
      "manager",
      `/api/v1/customers/${made.id}/approve`,
      {},
      key,
    );
    expect(approved).toMatchObject({
      status: "active",
      enrolmentStatus: "approved",
      customerState: "active",
    });
    const read = await call("manager", `/api/v1/customers/${made.id}`);
    expect(read).toMatchObject({
      status: "active",
      enrolmentStatus: "approved",
    });
    expect(
      (
        await call(
          "manager",
          "/api/v1/customers?awaitingApproval=true&limit=1&offset=0",
        )
      ).total,
    ).toBe(0);
    const replay = await call(
      "manager",
      `/api/v1/customers/${made.id}/approve`,
      {},
      key,
    );
    expect(replay).toEqual(approved);
    const [audit] =
      await h.db`select count(*)::int as count from audit_logs where action='customer.approve' and entity_id=${made.id}`;
    expect(audit.count).toBe(1);
  } finally {
    await h.close();
  }
}, 120000);
