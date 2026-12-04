import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError, ApiProvider, ApiStore, hashKey } from "../lib/api";
import type { RefOption } from "./customers/model";
import { TerritoryChannelField } from "./territory-channel-field";
import { performTerritoryAction } from "./territory-admin";

const key = ["customers", "reference"];
const rows: RefOption[] = [
  {
    list: "distribution_channel",
    salesOrgCode: "1000",
    code: "41",
    name: "Route Sales",
  },
  {
    list: "distribution_channel",
    salesOrgCode: "1000",
    code: "20",
    name: "Food Service",
  },
  {
    list: "distribution_channel",
    salesOrgCode: "2000",
    code: "20",
    name: "Food Service",
  },
];
function setup(channels = rows) {
  const store = new ApiStore();
  store.setData(key, {
    lists: {
      distribution_channel: channels,
      customer_group: [{ code: "Z1", name: "Not a channel" }],
    },
  });
  return store;
}
const render = (store: ApiStore, initialValue?: string) =>
  renderToStaticMarkup(
    <ApiProvider store={store}>
      <TerritoryChannelField initialValue={initialValue} />
    </ApiProvider>,
  );

describe("SP-0269 territory distribution channel", () => {
  it("uses the customer reference list, shows description/code, and keeps channel-name keys", () => {
    const html = render(setup());
    expect(html).toContain("Distribution Channel");
    expect(html).toContain(
      '<option value="Route Sales">Route Sales (41)</option>',
    );
    expect(html).toContain(
      '<option value="Food Service">Food Service (20)</option>',
    );
    expect(html.match(/value="Food Service"/g)).toHaveLength(1);
    expect(html).not.toContain("Not a channel");
    expect(html).not.toContain('value="41"');
    expect(html).not.toContain('name="channel" required');
    expect(html).not.toContain('name="channel" disabled');
    expect(html).toContain('aria-busy="false"');
  });

  it("preselects an existing channel when editing", () => {
    expect(render(setup(), "Route Sales")).toContain(
      '<option value="Route Sales" selected="">Route Sales (41)</option>',
    );
  });

  it("preserves a saved legacy/retired value without offering it on new territories", () => {
    const store = setup([
      ...rows,
      {
        list: "distribution_channel",
        code: "99",
        name: "Retired",
        active: false,
      },
    ]);
    const html = render(store, "Retired");
    expect(html).toContain(
      '<option value="Retired" selected="">Retired (current)</option>',
    );
    expect(html).not.toContain("Retired (99)");
    expect(render(store)).not.toContain("Retired");
  });

  it("shows loading without replacing the saved channel or inventing choices", () => {
    const html = render(new ApiStore(), "Previous channel");
    expect(html).toContain('aria-busy="true" disabled=""');
    expect(html).toContain("Loading distribution channels…");
    expect(html).toContain('<option value="Previous channel" selected="">');
    expect(html).not.toContain("Route Sales");
  });

  it("leaves the optional field empty when the official list is empty", () => {
    const html = render(setup([]));
    expect(html).toContain("No distribution channels available.");
    expect(html).toContain(
      '<option value="" selected="">Select channel (optional)</option>',
    );
    expect(html).not.toContain("Route Sales");
  });

  it("shows a retry on lookup failure rather than a free-text fallback", async () => {
    const store = new ApiStore();
    await store.fetch(hashKey(key), {
      fetcher: async () => {
        throw new ApiError({ code: "network", message: "Unavailable" });
      },
    });
    const html = render(store, "Route Sales");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Distribution channels could not be loaded.");
    expect(html).toContain("Try again");
    expect(html).toContain('aria-busy="false" disabled=""');
    expect(html).not.toMatch(/<input[^>]*name="channel"/);
  });

  it.each(["create", "edit"] as const)(
    "submits the selected channel name unchanged on %s",
    async (action) => {
      const data = new FormData();
      data.set("code", "SAMPLE");
      data.set("name", "SAMPLE Territory");
      data.set("orgUnitId", "unit");
      data.set("effectiveDate", "2099-01-01");
      data.set("channel", "Route Sales");
      const reason =
        action === "create"
          ? "Expansion of Coverage"
          : "Realignment of Territories";
      data.set("reason", reason);
      const mutations = {
        create: vi.fn(),
        edit: vi.fn(),
        transferOwner: vi.fn(),
        assignSalesperson: vi.fn(),
        endSalespersonAssignment: vi.fn(),
        deactivate: vi.fn(),
      };
      await performTerritoryAction(action, data, mutations, "territory");
      expect(mutations[action]).toHaveBeenCalledWith(
        expect.objectContaining({ channel: "Route Sales", reason }),
      );
    },
  );
});
