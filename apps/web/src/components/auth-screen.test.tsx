import { createElement, type FormEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  passwordToggleLabel,
  togglePasswordVisibility,
} from "../../../../packages/ui/src/components/password-visibility";
import { LiveClient } from "../lib/api/live";
import { ApiProvider } from "../lib/api/provider";
import { ApiStore } from "../lib/api/store";
import { SESSION_KEY } from "../lib/auth/client";
import { SessionProvider } from "../lib/auth/session";
import { configureTelemetry, telemetry } from "../lib/telemetry/client";
import { AuthScreen } from "./auth-screen";

const state = vi.hoisted(() => ({
  elements: [] as { type: string; props: Record<string, unknown> }[],
  replace: [] as string[],
  values: [] as unknown[],
  cursor: 0,
}));

// Retain component state across explicit SSR renders to inspect refusal recovery.
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const index = state.cursor++;
      if (!(index in state.values))
        state.values[index] =
          typeof initial === "function" ? initial() : initial;
      return [
        state.values[index],
        (next: unknown) => {
          state.values[index] =
            typeof next === "function" ? next(state.values[index]) : next;
        },
      ];
    },
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: (href: string) => state.replace.push(href),
    refresh: () => {},
    push: () => {},
  }),
}));
vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) =>
    createElement("img", { alt: String(props.alt ?? "") }),
}));

function capture(type: unknown, props: Record<string, unknown>) {
  if (
    type === "form" ||
    props.name === "password" ||
    typeof props?.["aria-label"] === "string"
  )
    state.elements.push({ type: String(type), props });
}
vi.mock("react/jsx-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-runtime")>();
  const wrap =
    (fn: typeof actual.jsx) =>
    (type: React.ElementType, props: Record<string, unknown>, key: string) => {
      capture(type, props);
      return fn(type, props, key);
    };
  return { ...actual, jsx: wrap(actual.jsx), jsxs: wrap(actual.jsxs) };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-dev-runtime")>();
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      capture(args[0], args[1] as Record<string, unknown>);
      return actual.jsxDEV(...args);
    },
  };
});

function render(mode: "login" | "register") {
  state.cursor = 0;
  state.elements = [];
  const store = new ApiStore();
  store.setData(SESSION_KEY, null); // signed out
  const live = new LiveClient(store, { url: () => "" });
  const markup = renderToStaticMarkup(
    createElement(
      ApiProvider,
      { store, live },
      createElement(
        SessionProvider,
        null,
        createElement(AuthScreen, { mode, next: "/issues" }),
      ),
    ),
  );
  return { markup, store };
}

function submitForm(values: Record<string, string>) {
  const form = state.elements.find((element) => element.type === "form");
  const onSubmit = form?.props.onSubmit as (
    event: FormEvent<HTMLFormElement>,
  ) => Promise<void>;
  vi.stubGlobal(
    "FormData",
    class {
      get(name: string) {
        return values[name] ?? null;
      }
    },
  );
  return onSubmit({
    preventDefault: () => {},
    currentTarget: {},
  } as unknown as FormEvent<HTMLFormElement>);
}

afterEach(() => {
  configureTelemetry(null);
  vi.unstubAllGlobals();
  state.replace = [];
  state.values = [];
});

function passwordProps() {
  return state.elements.find((element) => element.props.name === "password")!
    .props;
}

describe("AuthScreen on the Bun API", () => {
  it("links the public privacy policy from the sign-in footer (SP-0208)", () => {
    const { markup } = render("login");
    expect(markup).toContain('href="/privacy"');
  });

  it("renders the same sign-in screen with the eye button", () => {
    const { markup } = render("login");
    expect(markup).toContain("Sign in");
    expect(markup).toContain('type="password"');
    expect(markup).toContain('aria-label="Show password"');
    expect(markup).toContain('aria-pressed="false"');
    expect(markup).toContain("Help for testers");
    const eye = state.elements.find(
      (element) => element.props["aria-label"] === "Show password",
    );
    expect(typeof eye?.props.onPress).toBe("function");
    // The eye flips the field to visible and its name to "Hide password".
    const visible = togglePasswordVisibility(false);
    expect(visible).toBe(true);
    expect(passwordToggleLabel(visible)).toBe("Hide password");
  });

  it("posts the trimmed, lower-cased credentials to /api/auth/sign-in", async () => {
    render("login");
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await submitForm({ email: "  Ana@Example.COM ", password: "secret-pass" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/auth/sign-in");
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("same-origin");
    expect(JSON.parse(String(init?.body))).toEqual({
      email: "ana@example.com",
      password: "secret-pass",
    });
    expect(state.replace).toContain("/issues");
  });

  it("posts sign-up with the name to /api/auth/sign-up", async () => {
    render("register");
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await submitForm({
      name: " Ana Reyes ",
      email: "ana@example.com",
      password: "secret-pass",
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/auth/sign-up");
    expect(JSON.parse(String(init?.body))).toEqual({
      email: "ana@example.com",
      password: "secret-pass",
      name: "Ana Reyes",
    });
  });

  it("warns about Caps Lock without changing the password (SP-0292)", () => {
    expect(render("login").markup).not.toContain("Caps Lock is on");
    const key = (on: boolean) => ({
      getModifierState: (modifier: string) => on && modifier === "CapsLock",
    });
    (passwordProps().onKeyDown as (event: unknown) => void)(key(true));
    const warned = render("login").markup;
    expect(warned).toContain("Caps Lock is on. Passwords are case-sensitive.");
    expect(warned).toContain('aria-describedby="password-caps-lock"');
    (passwordProps().onKeyUp as (event: unknown) => void)(key(false));
    expect(render("login").markup).not.toContain("Caps Lock is on");
    (passwordProps().onKeyDown as (event: unknown) => void)(key(true));
    render("login");
    (passwordProps().onBlur as () => void)();
    expect(render("login").markup).not.toContain("Caps Lock is on");
  });

  it("offers password recovery after a confirmed credential refusal and accepts a corrected retry (SP-0292)", async () => {
    render("login");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: "invalid_credentials",
              message: "Email or password is incorrect",
            },
          }),
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    await submitForm({ email: " Ana@Example.COM ", password: " wrong-pass " });
    const markup = render("login").markup;
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("use Show password to check what you typed");
    expect(markup).toContain('href="/forgot-password"');
    expect(markup).toContain("Reset password</a>");
    expect(markup).toContain("instead of guessing again");
    expect(state.replace).toEqual([]);
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual({
      email: "ana@example.com",
      password: " wrong-pass ",
    });
    await submitForm({
      email: "ana@example.com",
      password: " Corrected-pass ",
    });
    expect(state.replace).toEqual(["/issues"]);
    expect(render("login").markup).not.toContain('role="alert"');
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1]?.body)).password).toBe(
      " Corrected-pass ",
    );
  });

  it.each([
    [401, "temporary_password_expired", "This temporary password has expired."],
    [403, "forbidden", "Your access has been turned off."],
    [429, "rate_limited", "Too many attempts"],
    [500, "invalid_credentials", "Something went wrong."],
  ])(
    "keeps a different refusal distinct (%i %s) (SP-0292)",
    async (status, code, message) => {
      render("login");
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(JSON.stringify({ error: { code, message } }), {
              status,
            }),
        ),
      );
      await submitForm({ email: "ana@example.com", password: "some-password" });
      const markup = render("login").markup;
      expect(markup).toContain(message);
      expect(markup).not.toContain("instead of guessing again");
      expect(markup).not.toContain("use Show password to check");
      expect(state.replace).toEqual([]);
    },
  );

  it("does not blame a connection failure on the password (SP-0292)", async () => {
    render("login");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await submitForm({ email: "ana@example.com", password: "some-password" });
    const markup = render("login").markup;
    expect(markup).toContain("Sign in could not be completed. Try again.");
    expect(markup).not.toContain("instead of guessing again");
    expect(markup).not.toContain("Check your details");
    expect(state.replace).toEqual([]);
  });

  it("keeps incorrect sign-in details in form/process history, permits a corrected retry, and never records credentials (SP-0281)", async () => {
    render("login");
    vi.stubGlobal("window", {});
    configureTelemetry({
      enabled: true,
      local: null,
      session: null,
      sendBeacon: null,
    });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: "invalid_credentials",
              message: "Wrong email or password.",
              retryable: false,
            },
          }),
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    await submitForm({ email: "ana@example.com", password: "wrong-pass" });
    expect(state.replace).toEqual([]);
    expect(
      telemetry()
        .queued()
        .filter((event) => event.type === "api_call"),
    ).toEqual([]);
    expect(
      telemetry()
        .queued()
        .filter((event) => event.type === "process")
        .map((event) => event.props),
    ).toEqual([
      { process: "sign_in", step: "password", status: "started" },
      {
        process: "sign_in",
        step: "password",
        status: "failed",
        error_code: "invalid_credentials",
      },
    ]);
    expect(
      telemetry()
        .queued()
        .filter((event) => event.type === "form_submit")
        .map((event) => event.props.result),
    ).toEqual(["server_rejected"]);

    await submitForm({ email: "ana@example.com", password: "corrected-pass" });
    expect(state.replace).toEqual(["/issues"]);
    expect(
      telemetry()
        .queued()
        .filter((event) => event.type === "form_submit")
        .map((event) => event.props.result),
    ).toEqual(["server_rejected", "success"]);
    expect(
      telemetry()
        .queued()
        .filter((event) => event.type === "process")
        .at(-1)?.props,
    ).toEqual({ process: "sign_in", step: "password", status: "completed" });
    const recorded = JSON.stringify(telemetry().queued());
    expect(recorded).not.toContain("ana@example.com");
    expect(recorded).not.toContain("wrong-pass");
    expect(recorded).not.toContain("corrected-pass");
  });
});
