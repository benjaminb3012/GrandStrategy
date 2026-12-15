import type { UserMeResponse } from "@openfront/shared/ApiSchemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ─── Mocks (mirrors tests/client/clan/ClanModalTestUtils.ts factories) ──────

vi.mock("../../src/client/Api", () => ({
  getUserMe: vi.fn(async () => false as const),
  invalidateUserMe: vi.fn(),
  fetchPlayerById: vi.fn(async () => null),
  setMarketingConsent: vi.fn(async () => true),
  getApiBase: vi.fn(() => ""),
}));

vi.mock("../../src/client/Auth", () => ({
  discordLogin: vi.fn(),
  googleLogin: vi.fn(),
  linkGoogle: vi.fn(async () => true),
  linkSteam: vi.fn(async () => true),
  steamLogin: vi.fn(),
  logOut: vi.fn(async () => true),
  reauthAfterPortalChange: vi.fn(async () => false),
  sendMagicLink: vi.fn(async () => true),
  getAuthHeader: vi.fn(async () => "Bearer test-token"),
}));

vi.mock("../../src/client/Utils", () => ({
  translateText: vi.fn((key: string) => key),
  showToast: vi.fn(),
  getDiscordAvatarUrl: vi.fn(() => null),
  copyToClipboard: vi.fn(),
  getMapName: vi.fn((m: string) => m),
  renderDuration: vi.fn(() => ""),
}));
vi.mock("@openfront/engine-lib/Format", () => ({
  renderNumber: vi.fn((n: number) => String(n)),
}));

vi.mock("../../src/client/CrazyGamesSDK", () => ({
  crazyGamesSDK: {
    isOnCrazyGames: vi.fn(() => false),
    getUserProfile: vi.fn(async () => null),
    showAuthPrompt: vi.fn(async () => null),
    isAvailable: false,
  },
}));

vi.mock("../../src/client/Cosmetics", () => ({
  fetchCosmetics: vi.fn(async () => null),
  translateCosmetic: vi.fn((v: unknown) => v),
}));

vi.stubGlobal("localStorage", {
  getItem: vi.fn(() => null),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
});

import { AccountModal } from "../../src/client/AccountModal";
import {
  discordLogin,
  googleLogin,
  linkGoogle,
  linkSteam,
} from "../../src/client/Auth";
import { fetchCosmetics } from "../../src/client/Cosmetics";

function makeUserMe(
  overrides: Partial<UserMeResponse["user"]>,
): UserMeResponse {
  return {
    user: { ...overrides },
    steamLicence: false,
    steamLicenceSince: null,
    noticesSeen: [],
    pendingMessages: [],
    player: {
      publicId: "test-player",
      adfree: false,
      unlimitedRanked: false,
      canCreatePublicLobbies: false,
      achievements: { singleplayerMap: [], player: [] },
      friends: [],
      subscription: null,
      currency: { soft: 100, hard: 10 },
    },
  };
}

describe("AccountModal — rendering", () => {
  let modal: AccountModal;

  beforeEach(async () => {
    if (!customElements.get("account-modal")) {
      customElements.define("account-modal", AccountModal);
    }
    modal = document.createElement("account-modal") as AccountModal;
    modal.setAttribute("inline", "");
    document.body.appendChild(modal);
    await modal.updateComplete;
  });

  afterEach(() => {
    document.body.removeChild(modal);
    vi.clearAllMocks();
    delete (window as { openfrontDesktop?: unknown }).openfrontDesktop;
  });

  // Directly install a resolved userMeResponse and flip off the loading state,
  // bypassing onOpen()'s network calls — this mirrors ClanModalTestUtils'
  // setState() helper, but userMeResponse is a plain private field (not a Lit
  // @state), so we force a render manually afterward.
  async function setLoggedInUser(userMe: UserMeResponse): Promise<void> {
    (
      modal as unknown as { userMeResponse: UserMeResponse | null }
    ).userMeResponse = userMe;
    (modal as unknown as { isLoadingUser: boolean }).isLoadingUser = false;
    modal.requestUpdate();
    await modal.updateComplete;
  }

  // onOpen kicks off getUserMe(); let the microtasks settle before asserting on
  // the rendered output.
  async function flushOpen(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await modal.updateComplete;
  }

  describe("the player card header", () => {
    function withCard(owns: boolean): UserMeResponse {
      const me = makeUserMe({ email: "a@b.c" });
      me.player.username = "iamlewis";
      me.player.flares = owns ? ["playerCard:standard"] : [];
      me.player.progress = {
        level: 80,
        prestige: 2,
        legend: false,
        xp: 204,
        xpInLevel: 204,
        xpForNext: 690,
      } as unknown as UserMeResponse["player"]["progress"];
      me.player.card = owns ? { trackers: [] } : null;
      return me;
    }

    it("a failed catalogue read is retried at the next opening; a good one is kept", async () => {
      const fetchMock = vi.mocked(fetchCosmetics);
      fetchMock.mockClear();
      fetchMock.mockResolvedValueOnce(null);
      const openAsOwner = async () => {
        modal.open();
        await flushOpen();
        await setLoggedInUser(withCard(true));
        await flushOpen();
      };
      await openAsOwner();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      // Not on every render: offline, that would be a request loop.
      modal.requestUpdate();
      await flushOpen();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      modal.close();
      fetchMock.mockResolvedValueOnce({} as never);
      await openAsOwner();
      expect(fetchMock).toHaveBeenCalledTimes(2);

      modal.close();
      await openAsOwner();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("account tab header is the player card for owners", async () => {
      await setLoggedInUser(withCard(true));
      expect(
        modal.querySelector("[data-account-card-header] player-card"),
      ).toBeTruthy();
      expect(
        modal.querySelector("[data-account-card-header] [data-xp-bar]"),
      ).toBeTruthy();
      // The header is one of the cards that animates.
      const card = modal.querySelector(
        "[data-account-card-header] player-card",
      ) as unknown as { animated: boolean };
      expect(card.animated).toBe(true);
      expect(modal.querySelector("[data-account-edit-card]")).toBeTruthy();
    });

    it("non-owners keep the profile card header and a get-a-background link", async () => {
      await setLoggedInUser(withCard(false));
      expect(modal.querySelector("player-card")).toBeNull();
      expect(modal.querySelector("profile-card")).toBeTruthy();
      expect(
        modal.querySelector("[data-account-get-card]")!.textContent,
      ).toContain("account_modal.get_card_background");
    });

    it("a background alone is the card: the header is the card", async () => {
      const me = withCard(false);
      me.player.flares = ["cardBackground:bg_pacific"];
      await setLoggedInUser(me);
      expect(modal.querySelector("player-card")).toBeTruthy();
      expect(modal.querySelector("[data-account-get-card]")).toBeNull();
    });

    it("Edit card opens the Inventory's Player card tab", async () => {
      await setLoggedInUser(withCard(true));
      window.location.hash = "";
      (modal.querySelector("[data-account-edit-card]") as HTMLElement).click();
      expect(window.location.hash).toBe("#modal=inventory&tab=card");
    });

    it("Get the card opens the Inventory's Player card tab too", async () => {
      await setLoggedInUser(withCard(false));
      window.location.hash = "";
      (modal.querySelector("[data-account-get-card]") as HTMLElement).click();
      expect(window.location.hash).toBe("#modal=inventory&tab=card");
    });

    it("connected accounts and the creator panel sit side by side", async () => {
      await setLoggedInUser(withCard(true));
      const panels = modal.querySelector("[data-account-panels]");
      expect(panels).toBeTruthy();
      expect(panels!.querySelector("creator-code-panel")).toBeTruthy();
    });
  });

  it("shows the Steam account (no link/login CTAs) for a Steam-primary user", async () => {
    const userMe = makeUserMe({
      steam: {
        steamId: "76561198000000001",
        personaName: "SnugglePuppy",
        avatarUrl: "https://cdn/x.jpg",
      },
    });
    await setLoggedInUser(userMe);

    // Logged-in Account tab is rendered (not the login-options screen).
    const steamHeader = modal.querySelector("steam-user-header");
    expect(steamHeader).toBeTruthy();

    // No login CTAs (Discord/Google login buttons, email field) — those only
    // render on the logged-out `renderLoginOptions()` screen.
    const text = modal.textContent ?? "";
    expect(text).not.toContain("main.login_discord");
    expect(text).not.toContain("main.login_google");

    // No Google-link CTA either — Steam is primary in v1, no linking UI.
    expect(text).not.toContain("account_modal.link_google");

    // Currency IS rendered for the Steam branch of renderLoggedInAs(); logging
    // out moved to the nav profile menu, so no log-out control here.
    expect(modal.querySelector("currency-display")).toBeTruthy();
    expect(text).not.toContain("nav_account_menu.log_out");
  });

  // The complement of the test above, and it earns its keep twice over:
  //
  // 1. It covers the direction the isSteamPrimary() primacy fix was about —
  //    a non-Steam user must keep their account-linking UI.
  // 2. It pins `account_modal.link_google` *positively*. The assertions above
  //    are negative checks against translation-key literals, which silently
  //    decay into no-ops if a key is ever renamed. Asserting the same key is
  //    present here means a rename breaks this test loudly instead.
  it("keeps the Google-link CTA for a Discord user (unaffected by the Steam branch)", async () => {
    const userMe = makeUserMe({
      discord: {
        id: "1",
        avatar: null,
        username: "player",
        global_name: null,
        discriminator: "0",
      },
    });
    await setLoggedInUser(userMe);

    const text = modal.textContent ?? "";

    // Discord takes the first branch of renderLoggedInAs() — no Steam header.
    expect(modal.querySelector("steam-user-header")).toBeNull();

    // The linking CTA a Steam-primary user does NOT get.
    expect(text).toContain("account_modal.link_google");

    // Still a logged-in view, not the login-options screen.
    expect(modal.querySelector("currency-display")).toBeTruthy();
    // Logging out lives in the nav profile menu now.
    expect(text).not.toContain("nav_account_menu.log_out");
  });

  // Desktop re-entry to the account-linking gate. The Electron preload exposes
  // `window.openfrontDesktop.showLinkGate()` for exactly this purpose; it is
  // absent entirely on plain web, which is the signal the action guards on.
  describe("desktop link-gate action", () => {
    function findLinkGateButton(): HTMLButtonElement | undefined {
      return Array.from(modal.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("account_modal.link_existing_account"),
      );
    }

    it("renders and calls showLinkGate() when the desktop bridge is present", async () => {
      const showLinkGate = vi.fn(async () => undefined);
      (window as unknown as { openfrontDesktop: unknown }).openfrontDesktop = {
        showLinkGate,
      };

      const userMe = makeUserMe({
        discord: {
          id: "1",
          avatar: null,
          username: "player",
          global_name: null,
          discriminator: "0",
        },
      });
      await setLoggedInUser(userMe);

      const button = findLinkGateButton();
      expect(button).toBeTruthy();

      button!.click();
      expect(showLinkGate).toHaveBeenCalledTimes(1);
    });

    it("does not render when the desktop bridge is absent (plain web)", async () => {
      const userMe = makeUserMe({
        discord: {
          id: "1",
          avatar: null,
          username: "player",
          global_name: null,
          discriminator: "0",
        },
      });
      await setLoggedInUser(userMe);

      expect(findLinkGateButton()).toBeUndefined();
    });

    // Pins the resolved ambiguity from the plan: guard on the function we
    // actually call, not a sibling property. A bridge exposing `linkGate` but
    // no callable `showLinkGate` must not render a dead button.
    it("does not render when the bridge exists but showLinkGate is not a function", async () => {
      (window as unknown as { openfrontDesktop: unknown }).openfrontDesktop = {
        linkGate: { open: vi.fn() },
      };

      const userMe = makeUserMe({
        discord: {
          id: "1",
          avatar: null,
          username: "player",
          global_name: null,
          discriminator: "0",
        },
      });
      await setLoggedInUser(userMe);

      expect(findLinkGateButton()).toBeUndefined();
    });
  });
  describe("FlockosWars account access", () => {
    it("renders the username/password account entry instead of provider OAuth buttons", async () => {
      (modal as unknown as { userMeResponse: unknown }).userMeResponse = null;
      (modal as unknown as { isLoadingUser: boolean }).isLoadingUser = false;
      modal.requestUpdate();
      await modal.updateComplete;

      const text = modal.textContent ?? "";
      expect(text).toContain("FLOCKOS");
      expect(text).toContain("Se connecter");
      expect(text).toContain("Créer un compte");
      expect(text).not.toContain("main.login_google");
      expect(text).not.toContain("main.login_discord");
      expect(text).not.toContain("main.login_steam");
    });

    it("opens the registration form with username and new-password fields", async () => {
      (modal as unknown as { userMeResponse: unknown }).userMeResponse = null;
      (modal as unknown as { isLoadingUser: boolean }).isLoadingUser = false;
      modal.requestUpdate();
      await modal.updateComplete;

      const register = Array.from(modal.querySelectorAll("button")).find((button) =>
        button.textContent?.includes("Créer un compte"),
      );
      expect(register).toBeTruthy();
      register!.click();
      await modal.updateComplete;

      expect(modal.querySelector('input[autocomplete="username"]')).toBeTruthy();
      expect(modal.querySelector('input[autocomplete="new-password"]')).toBeTruthy();
    });
  });

  // OPE-115. The Steam link is PERMANENT: Steam recommends that users cannot
  // self-unlink Steam from an external account, so there is no unlink control
  // and the warning has to be readable before the click. Both halves are
  // asserted because a regression in either is invisible in review and
  // irreversible for the player who hits it.
  it("offers a Steam link with the permanence warning to a Discord user", async () => {
    await setLoggedInUser(
      makeUserMe({
        discord: {
          id: "1",
          avatar: null,
          username: "player",
          global_name: null,
          discriminator: "0",
        },
      }),
    );

    const text = modal.textContent ?? "";
    expect(text).toContain("account_modal.link_steam");
    // The warning, before the click — afterwards the link already exists.
    expect(text).toContain("account_modal.link_steam_permanent");
  });

  it("shows the linked Steam account and NO unlink control", async () => {
    await setLoggedInUser(
      makeUserMe({
        discord: {
          id: "1",
          avatar: null,
          username: "player",
          global_name: null,
          discriminator: "0",
        },
        steam: {
          steamId: "76561198000000001",
          personaName: "SnugglePuppy",
          avatarUrl: "https://cdn/x.jpg",
        },
      }),
    );

    const text = modal.textContent ?? "";
    // The linked state, not the CTA.
    expect(text).toContain("account_modal.linked_to_steam");
    // The attached account is NAMED, not just reported as linked: a wrong link
    // cannot be undone by the player, so noticing it immediately is what makes
    // a support fix possible.
    //
    // querySelectorAll with a length, NOT querySelector: the singular form is
    // true for one header OR two, which is exactly how a duplicate render got
    // past this test. renderAccountTab already renders the header for every
    // branch, so the Steam row must not render its own.
    expect(modal.querySelectorAll("steam-user-header")).toHaveLength(1);
    // The explanation for why there is no unlink button stays visible.
    expect(text).toContain("account_modal.link_steam_permanent");
    // There is no unlink affordance anywhere, by key or by label.
    expect(text).not.toContain("unlink");
    expect(text).not.toContain("Unlink");
  });

  it("starts the Steam link when the button is clicked", async () => {
    await setLoggedInUser(
      makeUserMe({
        discord: {
          id: "1",
          avatar: null,
          username: "player",
          global_name: null,
          discriminator: "0",
        },
      }),
    );

    const button = Array.from(modal.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes("account_modal.link_steam"),
    );
    expect(button).toBeTruthy();
    button!.click();
    await modal.updateComplete;

    expect(linkSteam).toHaveBeenCalledTimes(1);
  });

  it("offers no Steam sign-in or link inside the desktop shell", async () => {
    // A shell player already holds the Steam identity through the native
    // ticket, so both surfaces would be no-ops that look like options.
    (window as unknown as { openfrontDesktop: unknown }).openfrontDesktop = {
      steam: {},
    };
    await setLoggedInUser(
      makeUserMe({
        discord: {
          id: "1",
          avatar: null,
          username: "player",
          global_name: null,
          discriminator: "0",
        },
      }),
    );

    const text = modal.textContent ?? "";
    expect(text).not.toContain("account_modal.link_steam");
    expect(text).not.toContain("main.login_steam");
  });

  // Pins main.login_steam POSITIVELY. The desktop-shell test above asserts its
  // absence against a translation-key literal, which decays into a no-op if
  // the key is ever renamed; this one breaks loudly instead.
  it("offers Sign in with Steam on the logged-out web login screen", async () => {
    (modal as unknown as { userMeResponse: unknown }).userMeResponse = null;
    (modal as unknown as { isLoadingUser: boolean }).isLoadingUser = false;
    modal.requestUpdate();
    await modal.updateComplete;

    const text = modal.textContent ?? "";
    expect(text).toContain("main.login_steam");
    expect(text).toContain("main.login_discord");
  });

  // Web sign-in never creates an account, so this is an ordinary outcome and
  // the message has to name the two routes that do work.
  it("explains that no account uses this Steam account yet", async () => {
    (modal as unknown as { userMeResponse: unknown }).userMeResponse = null;
    (modal as unknown as { isLoadingUser: boolean }).isLoadingUser = false;
    (modal as unknown as { loginError: string }).loginError = "no_account";
    modal.requestUpdate();
    await modal.updateComplete;

    const text = modal.textContent ?? "";
    expect(text).toContain("account_modal.login_no_account");
    expect(text).not.toContain("account_modal.login_email_exists");
  });
});
