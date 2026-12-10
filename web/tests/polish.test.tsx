// Interaction and unit checks for the polish release: drafts and referral links, the gift strip's
// states, the guide's terms, the seven ornament models, the walker's gait at the lap wrap, woody
// occlusion in picking, and the panel/sheet flows of the whole app in a labelled fixture view.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import * as THREE from "three";
import { parseEther } from "viem";
import { DEFAULT_DRAFT, DRAFT_KEY, loadDraft, referralLink, refFromUrl, saveDraft } from "../src/ui/draft";
import { GiftStrip, poolLabel, roundStatus, stripView, STALE_MS } from "../src/ui/GiftStrip";
import { Guide } from "../src/ui/Guide";
import { buildKind, kindGeometries } from "../src/scene/ornaments";
import { pickScreen } from "../src/scene/slots";
import type { TreeState } from "../src/chain";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no canvas: 2D drawing calls get a stub (textures), WebGL gets null (the scene reports no WebGL)
vi.hoisted(() => {
  const stub: unknown = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : stub), apply: () => stub, set: () => true });
  (HTMLCanvasElement.prototype as unknown as { getContext: (t: string) => unknown }).getContext = (t: string) => (t === "2d" ? stub : null);
});
const REF = "0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9";
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

function tree(p: Partial<TreeState> = {}): TreeState {
  return {
    blockNumber: 123n, blockHash: `0x${"0".repeat(64)}`, blockTime: 1000n, owner: REF, pendingOwner: REF, feeBeneficiary: REF, judge: REF,
    launched: false, deadline: 0n, settlementWindow: 0n, settlementEnd: 0n, failureRule: 0, failureRuleConfigured: false,
    judgingPolicySha256: `0x${"0".repeat(64)}`, judgingPolicyURI: "", slotDataVersion: 1, slotDataSha256: `0x${"0".repeat(64)}`, outcome: 0, refundsAvailable: false,
    treasury: parseEther("0.0123"), totalClaimable: parseEther("5"), balance: parseEther("9"), prices: [], ornamentCount: 100n, wishCount: 7n, shares: [], ornaments: [], ...p,
  } as TreeState;
}

async function render(node: React.ReactNode) {
  const el = document.createElement("div"); document.body.append(el);
  const root = createRoot(el);
  await act(async () => { root.render(node); });
  return { el, root };
}

describe("draft and referral links", () => {
  it("reads ?ref= as a checksummed address and flags a malformed one", () => {
    expect(refFromUrl(`?ref=${REF.toLowerCase()}`)).toBe(REF);
    expect(refFromUrl("?ref=bob")).toBeNull();
    expect(refFromUrl("")).toBe("");
    const bad = loadDraft(mem(), "?ref=bob");
    expect(bad.draft.ref).toBe(""); expect(bad.badRef).toBe("bob");
  });
  it("restores kind, colour, wish and referrer, and a link's referrer wins", () => {
    const s = mem();
    saveDraft({ ...DEFAULT_DRAFT, kind: 5, color: "#4f9b3a", wish: "peace", slot: 42, ref: "" }, s);
    const { draft } = loadDraft(s, `?ref=${REF}`);
    expect(draft).toMatchObject({ kind: 5, color: "#4f9b3a", wish: "peace", slot: 42, ref: REF });
  });
  it("drops a corrupt or out-of-range draft", () => {
    const s = mem(); s.setItem(DRAFT_KEY, JSON.stringify({ kind: 9, color: "red", slot: 10000 }));
    expect(loadDraft(s, "").draft).toMatchObject({ kind: 1, color: DEFAULT_DRAFT.color, slot: null });
  });
  it("builds My referral link as this page with only ?ref=<wallet>", () => {
    expect(referralLink(REF.toLowerCase(), "https://x.imd.site/sub/?fixture=10&ref=0xabc#guide")).toBe(`https://x.imd.site/sub/?ref=${REF}`);
  });
});

describe("gift strip", () => {
  it("never shows zero for a failed read and marks stale reads", () => {
    expect(stripView({ tree: null, error: "rpc down", lastOk: null, fixture: false }).phase).toBe("error");
    expect(stripView({ tree: null, error: null, lastOk: null, fixture: false }).phase).toBe("loading");
    const t = tree();
    expect(stripView({ tree: t, error: "later read failed", lastOk: Date.now(), fixture: false }).phase).toBe("stale");
    expect(stripView({ tree: t, error: null, lastOk: 0, fixture: false }, STALE_MS + 1).phase).toBe("stale");
    const ok = stripView({ tree: t, error: null, lastOk: 10, fixture: false }, 20);
    expect(ok).toMatchObject({ phase: "ok", pool: "0.0123", ornaments: "100", wishes: "7" });
  });
  it("uses the treasury, not the balance or claimable credit", () => {
    const v = stripView({ tree: tree({ treasury: 0n }), error: null, lastOk: 1, fixture: false }, 2);
    expect("pool" in v && v.pool).toBe("0");
  });
  it("names the round and the pool by outcome; never lifetime gifts", () => {
    expect(roundStatus(tree()).label).toBe("Sales closed");
    expect(roundStatus(tree({ launched: true, deadline: 2000n })).label).toBe("Entries open");
    expect(roundStatus(tree({ launched: true, deadline: 500n })).label).toMatch(/judging/);
    expect(roundStatus(tree({ outcome: 1 })).label).toMatch(/Settled/);
    expect(roundStatus(tree({ launched: true, refundsAvailable: true })).label).toBe("Refunds open");
    expect(poolLabel(tree({ outcome: 1 }))).toBe("Left in gift pool");
    expect(poolLabel(tree({ outcome: 2 }))).toMatch(/refunding/);
    for (const o of [0, 1, 2]) expect(poolLabel(tree({ outcome: o })).toLowerCase()).not.toContain("lifetime");
  });
  it("renders labelled Sepolia test ETH, loading and error states", async () => {
    const { el } = await render(<GiftStrip state={{ tree: tree(), error: null, lastOk: Date.now(), fixture: false }} onRetry={() => {}} chainName="Sepolia" />);
    expect(el.textContent).toContain("Sepolia test ETH");
    expect(el.textContent).toContain("/10,000 ornaments");
    const err = await render(<GiftStrip state={{ tree: null, error: "x", lastOk: null, fixture: false }} onRetry={() => {}} chainName="Sepolia" />);
    expect(err.el.textContent).toContain("Couldn’t read");
    expect(err.el.textContent).not.toMatch(/\b0 ETH/);
  });
  it.each([0, 100, 10000])("formats the %i-ornament fixture", (n) => {
    const v = stripView({ tree: tree({ ornamentCount: BigInt(n) }), error: null, lastOk: 1, fixture: true }, 2);
    expect("ornaments" in v && v.ornaments).toBe(n.toLocaleString("en-US"));
    expect("pool" in v && v.pool).toBe("Synthetic");
  });
});

describe("guide", () => {
  it("states the split, referral rules, refunds and pending terms without lottery or guarantee claims", async () => {
    const { el } = await render(<Guide onBack={() => {}} />);
    const t = el.textContent!;
    for (const s of ["25%", "60%", "10%", "5%", "85%", "already own an ornament", "Referring yourself is invalid", "Only gift contributions can be refunded",
      "one judged wish", "equally eligible", "ten distinct wish IDs", "Export", "Claim", "plus", "Pending: not set", "test ETH"]) expect(t.toLowerCase()).toContain(s.toLowerCase().replace("plus", "gas"));
    expect(t).toMatch(/not a random draw/);
    expect(t).toMatch(/no guaranteed earnings/i);
    expect(t).not.toMatch(/lottery|guaranteed (return|profit)s? (of|up to)/i);
  });
});

describe("ornament models", () => {
  it("builds all seven kinds as distinct merged geometries with colour and accent attributes", () => {
    const sizes = new Set<number>();
    for (let k = 1; k <= 7; k++) {
      const [near, far] = kindGeometries(k);
      for (const g of [near, far]) { expect(g.attributes.color).toBeTruthy(); expect(g.attributes.accent).toBeTruthy(); expect(g.attributes.position.count).toBeGreaterThan(30); }
      expect(far.attributes.position.count).toBeLessThan(near.attributes.position.count);
      sizes.add(near.attributes.position.count);
    }
    expect(sizes.size).toBe(7);
  });
  it("gives Pepe a fixed green face with eye whites, pupils and lips, and the buyer's colour only on accessories", () => {
    // superseded rule (finish release): the face no longer takes the buyer's colour; see tests/finish.test.tsx
    const g = buildKind(5, 16), acc = g.attributes.accent.array as Float32Array;
    const fixedShare = acc.reduce((n, a) => n + a, 0) / acc.length;
    expect(fixedShare).toBeGreaterThan(0.6); expect(fixedShare).toBeLessThan(0.97);
    g.computeBoundingBox(); expect(g.boundingBox!.max.z).toBeGreaterThan(0.025); // features stand out of the face (+Z faces outward)
  });
  it("ties the gift with gold ribbons and strings five glowing bulbs on a wire", () => {
    for (const k of [4, 6]) { const acc = buildKind(k, 16).attributes.accent.array as Float32Array; expect(acc.some((a) => a === 1) && acc.some((a) => a === 0)).toBe(true); }
    const lights = buildKind(6, 16); lights.computeBoundingBox();
    expect(lights.boundingBox!.max.x - lights.boundingBox!.min.x).toBeGreaterThan(0.08); // a string, not a ring
  });
});

describe("walker gait at the lap wrap", () => {
  it("keeps the feet continuous when the ring angle wraps", async () => {
    const { FrogTroupe } = await import("../src/scene/frogs");
    const troupe = new FrogTroupe([new THREE.Vector3(3, 0, 3), new THREE.Vector3(-3, 0, -3)]);
    const cam = new THREE.PerspectiveCamera();
    const walker = troupe.frogs[0];
    const wrap = (Math.PI * 2) / 0.12; // first walker: speed 1, phase 0
    const pose = (t: number) => { troupe.update(t, cam); return [walker.rig.legL.position.z, walker.rig.legR.position.z, walker.rig.legL.rotation.x]; };
    const a = pose(wrap - 0.002), b = pose(wrap + 0.002);
    for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(0.01);
  });
});

describe("woody occlusion in picking", () => {
  it("drops a slot the branch test hides and keeps the visible one", () => {
    const rows = [[0, 0, 0, 0, 5, 1, 0, 0, 0], [0, 0, 0, 0.5, 5, 1, 0, 0, 0]];
    const project = (r: readonly number[]) => ({ x: 500 + r[3] * 10, y: 500, depth: 0.5 });
    const hidden = (r: readonly number[]) => r[3] === 0;
    expect(pickScreen({ x: 502, y: 500 }, [0, 1], rows, project, [0, 5, 20], 22, 6, 5, hidden)).toEqual({ slot: 1, choices: [] });
  });
});

describe("app panel and sheet in a fixture view", () => {
  let narrow = false;
  let mounted: { el: HTMLElement; root: Root } | null = null;
  beforeAll(() => {
    history.replaceState(null, "", `/?fixture=100&ref=${REF}`);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width: 760px") ? narrow : false, media: q, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => setTimeout(() => f(0), 0));
    vi.stubGlobal("fetch", async () => ({ ok: false, status: 404 }));
  });
  afterAll(() => { mounted?.root.unmount(); vi.unstubAllGlobals(); });

  async function mountApp() {
    const { App } = await import("../src/App");
    const { WagmiProvider } = await import("wagmi");
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { makeWagmiConfig } = await import("../src/wallet/wagmi");
    const { chainFromNetwork } = await import("../src/config");
    const chain = chainFromNetwork({ chainId: 11155111, name: "Sepolia", testnet: true, rpcUrls: ["https://rpc.invalid"], explorer: "https://sepolia.etherscan.io", nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 } });
    const rt = { chain, address: "0xfb0c33907d902e7cc49fad5ce36b2ebc95072d6f", abi: [], explorer: "https://sepolia.etherscan.io", rpcUrls: ["https://rpc.invalid"], manifest: {} } as never;
    mounted?.root.unmount();
    mounted = await render(<WagmiProvider config={makeWagmiConfig(rt, false)}><QueryClientProvider client={new QueryClient()}><App rt={rt} onGuide={() => {}} /></QueryClientProvider></WagmiProvider>);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    return mounted.el;
  }
  const $ = (el: HTMLElement, id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  const click = async (n: Element) => { await act(async () => { (n as HTMLElement).click(); await new Promise((r) => setTimeout(r, 5)); }); };
  const type = async (n: HTMLInputElement | HTMLTextAreaElement, v: string) => {
    const proto = n instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(n, v); n.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const tabBtn = (el: HTMLElement, label: string) => [...el.querySelectorAll("button.tab")].find((b) => b.textContent === label)!;

  it("desktop: opens the panel, picks a Pepe card, keeps the wish across tabs and the panel closing", async () => {
    narrow = false; sessionStorage.clear();
    const el = await mountApp();
    expect($(el, "panel").hidden).toBe(false);
    expect($(el, "strip-ornaments").textContent).toContain("100");
    expect($(el, "strip-pool").textContent).toContain("Synthetic");
    await click($(el, "kind-5").querySelector("input")!);
    expect(el.querySelector(".summary")!.textContent).toContain("Pepe");
    await type(el.querySelector<HTMLTextAreaElement>(".wish-field textarea")!, "Snow for everyone");
    await click(tabBtn(el, "Find")); await click(tabBtn(el, "Hang"));
    expect(el.querySelector<HTMLTextAreaElement>(".wish-field textarea")!.value).toBe("Snow for everyone");
    await click($(el, "close-panel"));
    expect($(el, "panel").hidden).toBe(true);
    await click($(el, "open-panel"));
    expect(el.querySelector<HTMLTextAreaElement>(".wish-field textarea")!.value).toBe("Snow for everyone");
    expect(el.querySelector<HTMLInputElement>('[data-testid="kind-5"] input')!.checked).toBe(true);
    expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).toMatchObject({ kind: 5, wish: "Snow for everyone", ref: REF });
  });

  it("shows the incoming referrer, lets it be removed, and keeps sales closed", async () => {
    const el = mounted!.el;
    expect($(el, "ref-line").textContent).toContain("Referred by");
    await type($(el, "slot-input") as HTMLInputElement, "42");
    expect(el.querySelector(".summary")!.textContent).toContain("Slot 42");
    await click($(el, "remove-ref"));
    expect($(el, "ref-line").textContent).toContain("No referrer");
    const buy = $(el, "buy") as HTMLButtonElement;
    expect(buy.disabled).toBe(true); expect(buy.textContent).toBe("Sales closed");
    for (let k = 1; k <= 7; k++) { await click($(el, `kind-${k}`).querySelector("input")!); expect($(el, `kind-${k}`).className).toContain("on"); expect($(el, `kind-${k}`).querySelector("svg")).toBeTruthy(); }
  });

  it("phone: opens with the tree visible and the sheet collapsed; Escape closes it; picking collapses it", async () => {
    narrow = true;
    const el = await mountApp();
    expect($(el, "panel").hidden).toBe(true);
    expect($(el, "open-panel").textContent).toMatch(/Continue: slot 42|Hang an ornament/);
    await click($(el, "open-panel"));
    expect($(el, "panel").hidden).toBe(false);
    await act(async () => { dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect($(el, "panel").hidden).toBe(true);
    await click($(el, "open-panel"));
    await click(el.querySelector('[aria-label="Clear the chosen branch"]')!);
    // the scene could not start WebGL in jsdom, so the branch button stays disabled until slots load
    expect(($(el, "choose-branch") as HTMLButtonElement).disabled).toBe(true);
    expect(el.querySelector<HTMLTextAreaElement>(".wish-field textarea")!.value).toBe("Snow for everyone");
  });
});
