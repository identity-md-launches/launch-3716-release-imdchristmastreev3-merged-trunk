import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccount, useWalletClient } from "wagmi";
import { parseEther, type Address, type PublicClient } from "viem";
import { KINDS, MODEL_CREDIT, MODEL_LOD_URLS, NOTICES_URL, REFRESH_MS, SLOT_FILE_URL, type Runtime } from "./config";
import { BlockChangedError, checkReferrer, makePublicClient, readAccount, readTree, readWishes, sendTx, switchToChain, watchTx, type AccountState, type Eip1193, type Ornament, type RefCheck, type TreeState, type TxPhase, type TxRequest, type WatchedTx } from "./chain";
import { colorToHex, explainError, formatDuration, formatEth, formatUtc, hexToColor, sha256Hex, short, utf8Bytes, validAddress, ZERO, ZERO32 } from "./lib";
import { TreeScene, type ViewName } from "./scene/TreeScene";
import { fixtureOrnaments, loadSlots, parseSlot, type LoadedSlots } from "./scene/slots";
import { canDispatch, RELEASE_CLOSED, RELEASE_CLOSED_BUY_NOTE, RELEASE_CLOSED_NOTE, refundAmounts } from "./release";
import { ConnectSheet } from "./wallet/ConnectSheet";
import { GiftStrip } from "./ui/GiftStrip";
import { SerialRead } from "./serial";
import { OrnamentIcon } from "./ui/OrnamentIcon";
import { cacheKey, EarningsTracker, localStore, type EarningsState } from "./referrals";
import { loadDraft, referralLink, saveDraft, syncRefInUrl, type Draft } from "./ui/draft";

type Tab = "hang" | "find" | "wish" | "refer" | "account" | "rules" | "setup" | "export";
const TAB_TITLES: Record<Tab, string> = { hang: "Hang an ornament", find: "Find an ornament", wish: "Enter a free wish", refer: "Your referral link", account: "Your balances", rules: "Rules and public data", setup: "Contract roles", export: "Export wishes" };
const PENDING_KEY = "imd-tree-pending-tx";
const NARROW = "(max-width: 760px)";
/** Phones held sideways: the panel is a short side panel, not a bottom sheet. Must match the CSS rule in styles.css. */
const LANDSCAPE = "(min-width: 561px) and (max-height: 500px)";
const sheetMode = () => matchMedia(NARROW).matches && !matchMedia(LANDSCAPE).matches;
type FocusTarget = "branch" | "choices" | "selected" | "slot-input" | "pick";
const FOCUS_SELECTOR: Record<FocusTarget, string> = {
  branch: '[data-focus="branch"]', choices: '[data-testid="pick-choices"] .choices button', selected: '[data-focus="selected"]',
  "slot-input": "#slot-input", pick: '[data-testid="pick-bar"] button',
};
/** ?fixture=0|100|10000 (or the older #fixture=): an isolated, labelled synthetic view. No chain reads, no wallet, no writes. */
export const fixtureCount = (() => {
  const v = new URLSearchParams(location.search).get("fixture") ?? /fixture=(\d+)/.exec(location.hash)?.[1];
  return v != null && /^\d+$/.test(v) ? Math.min(10000, Number(v)) : null;
})();
const FIXTURE = fixtureCount != null;

/** The synthetic state a fixture view shows. Every value is labelled synthetic on the page. */
function fixtureTree(n: number): TreeState {
  return {
    blockNumber: 0n, blockHash: ZERO32, blockTime: 0n, owner: ZERO, pendingOwner: ZERO, feeBeneficiary: ZERO, judge: ZERO,
    launched: false, deadline: 0n, settlementWindow: 0n, settlementEnd: 0n, failureRule: 0, failureRuleConfigured: false,
    judgingPolicySha256: ZERO32, judgingPolicyURI: "", slotDataVersion: 0, slotDataSha256: ZERO32, outcome: 0, refundsAvailable: false,
    treasury: 0n, totalClaimable: 0n, balance: 0n, prices: KINDS.map((k) => parseEther(k.eth)), ornamentCount: BigInt(n), wishCount: 0n,
    shares: Array(10).fill(0), ornaments: fixtureOrnaments(n),
  };
}
const VIEWS: [ViewName, string][] = [["front", "Front"], ["side", "Side"], ["rear", "Rear"], ["close", "Close"]];
export const SWATCHES: [string, string][] = [["#c8102e", "Red"], ["#e9b949", "Gold"], ["#f5f1e6", "Ivory"], ["#1f8a5f", "Emerald"], ["#4f9b3a", "Frog green"], ["#1f5fbf", "Blue"], ["#9fd3ff", "Ice"], ["#7b2cbf", "Plum"]];

export function App({ rt, onGuide }: { rt: Runtime; onGuide: () => void }) {
  const client = useMemo<PublicClient>(() => makePublicClient(rt), [rt]);
  const { address, isConnected, chainId, connector } = useAccount();
  const { data: wallet } = useWalletClient();
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<TreeScene | null>(null);
  const [slots, setSlots] = useState<LoadedSlots | null>(null);
  const [tree, setTree] = useState<TreeState | null>(null);
  const [lastOk, setLastOk] = useState<number | null>(null);
  const [accountRead, setAccountRead] = useState<{ scope: string; tree: TreeState; data: AccountState } | null>(null);
  const accountScope = isConnected && address ? `${chainId}:${address.toLowerCase()}` : "";
  const acct = accountRead?.scope === accountScope && accountRead.tree === tree ? accountRead.data : null;
  /** The public (treasury, ornaments, wishes) read and the wallet-only read fail independently. */
  const [publicError, setPublicError] = useState<string | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [accountRetry, setAccountRetry] = useState(0);
  const [sceneMsg, setSceneMsg] = useState("Loading the tree…");
  const [tab, setTab] = useState<Tab>("hang");
  const [selected, setSelected] = useState<number | null>(null);
  /** Slots under an ambiguous tap, nearest first; the visitor picks one. */
  const [choices, setChoices] = useState<number[] | null>(null);
  const [tx, setTx] = useState<TxPhase | null>(null);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [rendered, setRendered] = useState<number | null>(null);
  const [view, setView] = useState<ViewName>("front");
  // the draft survives tab changes, the sheet closing and reloads (sessionStorage)
  const [{ draft: initialDraft, badRef }] = useState(() => loadDraft());
  const [draft, setDraftState] = useState<Draft>(initialDraft);
  /** The referrer field as typed. A valid address (or "") applies to the draft at once; an invalid edit stays here, unapplied. */
  const [refEdit, setRefEdit] = useState(initialDraft.ref);
  useEffect(() => { setRefEdit(draft.ref); }, [draft.ref]);
  const removeRef = useCallback(() => { setDraftState((d) => ({ ...d, ref: "" })); setRefEdit(""); }, []);
  const setDraft = useCallback((patch: Partial<Draft>) => setDraftState((d) => ({ ...d, ...patch })), []);
  useEffect(() => { saveDraft(draft); }, [draft]);
  useEffect(() => { if (!FIXTURE) syncRefInUrl(draft.ref); }, [draft.ref]);
  // phones open with the tree visible and the panel collapsed; wider screens open the side panel
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  const [open, setOpen] = useState(() => !matchMedia(NARROW).matches);
  const [picking, setPicking] = useState(false);
  const pickingRef = useRef(false);
  pickingRef.current = picking;
  const reopenAfterPick = useRef(false);
  const [pickMsg, setPickMsg] = useState("");
  /** A slot to fly to once the panel or sheet has its new bounds (consumed by the framing effect). */
  const pendingFocus = useRef<number | null>(null);
  const [frameReq, setFrameReq] = useState(0);
  const [focusTarget, setFocusTarget] = useState<{ el: FocusTarget; n: number } | null>(null);
  const focusNext = useCallback((el: FocusTarget) => setFocusTarget((f) => ({ el, n: (f?.n ?? 0) + 1 })), []);
  const openRef = useRef(open);
  openRef.current = open;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openBtnRef = useRef<HTMLButtonElement>(null);

  const wrongChain = !FIXTURE && isConnected && chainId !== rt.chain.id;
  // fixture views never write: no wallet is ever "ready" there
  const ready = !FIXTURE && isConnected && !wrongChain && !!wallet?.account && !!address
    && wallet.account.address.toLowerCase() === address.toLowerCase() && wallet.chain?.id === rt.chain.id;
  const signingScope = useRef("");
  signingScope.current = ready ? accountScope : "";

  useEffect(() => {
    const mq = matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const openPanel = useCallback((t?: Tab) => {
    if (t) setTab(t);
    setOpen(true);
    requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
  }, []);
  const closePanel = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => openBtnRef.current?.focus({ preventScroll: true }));
  }, []);

  // keyboard focus follows the flow: pick bar while choosing, then back to the Branch control in the sheet
  useEffect(() => {
    if (!focusTarget) return;
    const id = requestAnimationFrame(() => {
      if (focusTarget.el === "slot-input") { const d = document.getElementById("advanced") as HTMLDetailsElement | null; if (d) d.open = true; }
      document.querySelector<HTMLElement>(FOCUS_SELECTOR[focusTarget.el])?.focus({ preventScroll: focusTarget.el === "pick" });
    });
    return () => cancelAnimationFrame(id);
  }, [focusTarget]);

  function finishPicking() {
    setPicking(false); setPickMsg("");
    if (reopenAfterPick.current) { reopenAfterPick.current = false; setOpen(true); }
    focusNext("branch");
  }
  const finishRef = useRef(finishPicking);
  finishRef.current = finishPicking;
  /** A branch chosen on the tree or in the chooser: only a free one becomes the draft, then the camera frames it. */
  function pickBranch(slot: number) {
    if (scene.current?.isSold(slot) || bySlotRef.current.has(slot)) { setPickMsg(`Slot ${slot} is taken. Choose a gold marker.`); return; }
    setChoices(null);
    setDraftState((d) => ({ ...d, slot })); setSelected(slot);
    pendingFocus.current = slot; setFrameReq((n) => n + 1);
    finishPicking();
  }
  const pickBranchRef = useRef(pickBranch);
  pickBranchRef.current = pickBranch;
  /** A confirmed ornament tapped on the tree: show its details (opening the phone sheet) and frame it above the sheet. */
  function showOrnament(slot: number) {
    setChoices(null); setSelected(slot);
    if (matchMedia(NARROW).matches) { pendingFocus.current = slot; setFrameReq((n) => n + 1); if (!openRef.current) setOpen(true); }
    focusNext("selected");
  }
  const showRef = useRef(showOrnament);
  showRef.current = showOrnament;

  // ---------- scene first, then chain data ----------
  useEffect(() => {
    if (!canvas.current) return;
    let s: TreeScene;
    try { s = new TreeScene(canvas.current); } catch { setSceneMsg("This browser could not start WebGL. The controls still work."); return; }
    scene.current = s;
    let active = true;
    const diagnostics = s.diagnostics();
    Object.defineProperty(window, "__tree", { value: diagnostics, configurable: true });
    s.onPick = (slot) => { if (pickingRef.current) pickBranchRef.current(slot); else showRef.current(slot); };
    s.onAmbiguous = (list) => { setChoices(list); if (matchMedia(NARROW).matches) setOpen(true); focusNext("choices"); };
    s.onRendered = (n) => setRendered(n);
    const vis = () => s.setRunning(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", vis);
    vis();
    Promise.all([s.loadTree(MODEL_LOD_URLS), loadSlots(SLOT_FILE_URL)])
      .then(([, ls]) => {
        if (!active) return;
        s.setSlots(ls.file); setSlots(ls); setSceneMsg("");
        if (fixtureCount != null) s.setOrnaments(fixtureOrnaments(fixtureCount));
      })
      .catch((e) => { if (active) setSceneMsg(`The tree did not load: ${explainError(e)}`); });
    return () => {
      active = false;
      scene.current = null;
      Reflect.deleteProperty(window, "__tree");
      document.removeEventListener("visibilitychange", vis);
      s.dispose();
    };
  }, []);

  const startPicking = () => {
    if (scene.current && scene.current.freeCount() === 0) return;
    setPicking(true); setChoices(null); setPickMsg("");
    reopenAfterPick.current = matchMedia(NARROW).matches;
    if (reopenAfterPick.current) setOpen(false); // the sheet gets out of the way while choosing a branch
    focusNext("pick");
  };
  /** Keyboard route out of tree picking: back to the sheet with Advanced open and the slot field focused. */
  const typeSlot = () => {
    setPicking(false); setPickMsg(""); setTab("hang");
    if (reopenAfterPick.current) { reopenAfterPick.current = false; setOpen(true); }
    focusNext("slot-input");
  };
  useEffect(() => { scene.current?.setPickEmpty(picking); }, [picking]);

  const [viewsOpen, setViewsOpen] = useState(false);
  // the open camera menu: sized to the room above its toggle, with the current view scrolled into it
  useEffect(() => {
    if (!viewsOpen) return;
    sizeViewsMenu();
    document.querySelector<HTMLElement>(".views.menu-open .view.on")?.scrollIntoView({ block: "nearest" });
  }, [viewsOpen]);
  // Escape: cancel branch selection first, else close the phone sheet
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (viewsOpen) { setViewsOpen(false); document.querySelector<HTMLElement>("[data-testid=views-toggle]")?.focus(); return; }
      if (pickingRef.current) { finishRef.current(); return; }
      // the sheet on phones and the side panel elsewhere both close with Escape; focus returns to Open
      if (open) closePanel();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open, closePanel, viewsOpen]);
  // the compact camera menu closes on a tap anywhere else
  useEffect(() => {
    if (!viewsOpen) return;
    const away = (e: PointerEvent) => { if (!(e.target as Element)?.closest?.(".views")) setViewsOpen(false); };
    addEventListener("pointerdown", away);
    return () => removeEventListener("pointerdown", away);
  }, [viewsOpen]);

  // One public read in flight at a time (SerialRead): a read slower than REFRESH_MS is never
  // abandoned; the tick during it is skipped and the result is shown when it lands.
  const refreshLatest = useRef<(again?: boolean) => Promise<void>>(async () => {});
  const refresh = useCallback((again = false): Promise<void> => refreshLatest.current(again), []);
  useEffect(() => {
    if (FIXTURE) {
      refreshLatest.current = async () => { setTree(fixtureTree(fixtureCount!)); setLastOk(Date.now()); };
      void refreshLatest.current();
      return;
    }
    const reader = new SerialRead(() => readTree(client, rt), (t) => { setTree(t); setPublicError(null); setLastOk(Date.now()); }, (e) => setPublicError(explainError(e)));
    refreshLatest.current = (again = false) => reader.run(again);
    void reader.run();
    const id = setInterval(() => void reader.run(), REFRESH_MS);
    return () => { clearInterval(id); reader.stop(); };
  }, [client, rt]);
  // the wallet-only read, at the confirmed public block; its failure never marks the gift strip stale
  useEffect(() => {
    setAccountError(null);
    if (FIXTURE || !tree || !address || !accountScope) return;
    let live = true;
    const scope = accountScope, t = tree;
    readAccount(client, rt, address, t.blockNumber)
      .then((data) => { if (live) setAccountRead({ scope, tree: t, data }); })
      .catch((e) => { if (live) setAccountError(explainError(e)); });
    return () => { live = false; };
  }, [client, rt, address, accountScope, tree, accountRetry]);
  const retryAccount = useCallback(() => setAccountRetry((n) => n + 1), []);
  // re-render twice a minute so a read that stopped refreshing is marked stale
  const [, setTick] = useState(0);
  useEffect(() => { const id = setInterval(() => setTick((n) => n + 1), 30_000); return () => clearInterval(id); }, []);

  // Tell the scene which part of the canvas the header, the panel or sheet and the dock leave visible,
  // and re-frame the tree whenever any of them (or the viewport) changes.
  useEffect(() => {
    const top = document.querySelector<HTMLElement>(".top"), panel = document.querySelector<HTMLElement>(".panel");
    const dock = document.querySelector<HTMLElement>(".dock"), views = document.querySelector<HTMLElement>(".views");
    const root = document.documentElement;
    const update = () => {
      const isNarrow = sheetMode();
      const overlays = [...document.querySelectorAll<HTMLElement>(".fixture, .pick-bar")];
      const headerBottom = Math.max(top?.getBoundingClientRect().bottom ?? 0, isNarrow && views ? views.getBoundingClientRect().bottom + 4 : 0,
        ...overlays.map((o) => o.getBoundingClientRect().bottom + 4));
      const p = open && panel ? panel.getBoundingClientRect() : null;
      const d = dock?.getBoundingClientRect();
      // CSS positions the camera bar from these: under the header on portrait phones, 8 px above the dock elsewhere
      root.style.setProperty("--top-h", `${Math.round(top?.getBoundingClientRect().bottom ?? 0)}px`);
      if (d && d.height > 0) root.style.setProperty("--dock-top", `${Math.ceil(innerHeight - d.top)}px`);
      sizeViewsMenu();
      if (isNarrow) {
        // phone: the open sheet or, when collapsed, the dock is the bottom obstruction
        const r = p ?? d;
        scene.current?.setObstructions(headerBottom, r ? { left: 0, top: r.top, width: innerWidth } : null, 0);
      } else {
        scene.current?.setObstructions(headerBottom, p ? { left: p.left, top: p.top, width: p.width } : null, d && d.height > 0 ? Math.max(0, innerHeight - d.top) : 0);
      }
      if (pendingFocus.current != null && scene.current) { scene.current.focusSlot(pendingFocus.current); pendingFocus.current = null; }
    };
    const ro = new ResizeObserver(update);
    for (const el of [top, panel, dock, views]) if (el) ro.observe(el);
    addEventListener("resize", update);
    addEventListener("orientationchange", update);
    window.visualViewport?.addEventListener("resize", update);
    update();
    return () => { ro.disconnect(); removeEventListener("resize", update); removeEventListener("orientationchange", update); window.visualViewport?.removeEventListener("resize", update); };
  }, [open, picking, narrow, tab, frameReq]);
  useEffect(() => { if (slots && tree && fixtureCount == null) scene.current?.setOrnaments(tree.ornaments); }, [slots, tree]);

  // resume a transaction that was pending when the page was closed
  const txLock = useRef(false);
  const track = useCallback((fn: string) => (p: TxPhase) => {
    setTx(p);
    if (p.phase === "pending") localStorage.setItem(PENDING_KEY, JSON.stringify({ hash: p.hash, label: p.label, functionName: fn }));
    if (p.phase === "replaced") localStorage.setItem(PENDING_KEY, JSON.stringify({ hash: p.hash, label: p.label, functionName: fn, reason: p.reason }));
    if (p.phase === "done" || p.phase === "reverted" || p.phase === "cancelled") {
      txLock.current = false;
      localStorage.removeItem(PENDING_KEY);
    }
  }, []);
  useEffect(() => {
    if (FIXTURE) return;
    let saved: WatchedTx;
    try {
      const raw = localStorage.getItem(PENDING_KEY);
      if (!raw) return;
      saved = JSON.parse(raw);
      if (!/^0x[0-9a-f]{64}$/i.test(saved.hash) || typeof saved.label !== "string") throw new Error("Invalid saved transaction");
    } catch {
      localStorage.removeItem(PENDING_KEY);
      return;
    }
    let active = true;
    txLock.current = true;
    const { hash, label, reason } = saved;
    setTx(reason ? { phase: "replaced", hash, label, reason } : { phase: "pending", hash, label });
    watchTx(client, rt, saved, (phase) => { if (active) track(saved.functionName)(phase); })
      .then(() => { if (active) return refreshLatest.current(true); })
      .catch((e) => {
        if (active) setTx({ phase: "error", label, message: `Receipt unavailable. Reload to resume tracking. ${explainError(e)}` });
      });
    return () => { active = false; };
  }, [client, rt, track]);

  const bySlot = useMemo(() => new Map((tree?.ornaments ?? []).map((o) => [o.slot, o])), [tree]);
  const bySlotRef = useRef(bySlot);
  bySlotRef.current = bySlot;
  const busy = txLock.current || (tx != null && ["simulating", "signing", "pending", "replaced"].includes(tx.phase));

  const run = async (req: TxRequest) => {
    if (!canDispatch(req.functionName, FIXTURE) || !wallet || !ready || txLock.current) return;
    txLock.current = true;
    let submitted = false;
    try {
      await sendTx(client, wallet, rt, req, (phase) => {
        if (phase.phase === "pending") submitted = true;
        track(req.functionName)(phase);
      }, () => signingScope.current === accountScope);
      await refreshLatest.current(true);
    } catch (e) {
      setTx({ phase: "error", label: req.label, message: submitted
        ? `Receipt unavailable. Reload to resume tracking. ${explainError(e)}`
        : explainError(e) });
    } finally {
      if (!submitted) txLock.current = false;
    }
  };

  const doSwitch = async () => {
    setSwitching(true); setSwitchError(null);
    try { await switchToChain((await connector!.getProvider()) as Eip1193, rt); } catch (e) { setSwitchError(explainError(e)); }
    setSwitching(false);
  };

  // the incoming referrer, checked against the confirmed block with the contract's own rule
  const [refCheck, setRefCheck] = useState<RefCheck | null>(null);
  const [refRetry, setRefRetry] = useState(0);
  const retryRef = useCallback(() => setRefRetry((n) => n + 1), []);
  const treeBlock = tree?.blockNumber;
  useEffect(() => {
    setRefCheck(null);
    if (FIXTURE || !draft.ref || !validAddress(draft.ref) || treeBlock == null) return;
    let live = true;
    checkReferrer(client, rt, draft.ref as Address, address, treeBlock).then((r) => { if (live) setRefCheck(r); });
    return () => { live = false; };
  }, [client, rt, draft.ref, address, treeBlock, refRetry]);

  const slotVerified = !!tree && !!slots && tree.slotDataVersion === slots.file.version && tree.slotDataSha256 === `0x${slots.sha256}`;
  const isOwner = !!address && !!tree && address.toLowerCase() === tree.owner.toLowerCase();
  const isPending = !!address && !!tree && address.toLowerCase() === tree.pendingOwner.toLowerCase();
  const isJudge = !!address && !!tree && tree.judge !== ZERO && address.toLowerCase() === tree.judge.toLowerCase();
  const sel = selected != null ? bySlot.get(selected) : undefined;

  // a Find result keeps the sheet open with its details and frames the ornament in the space above it
  const go = (slot: number) => { setChoices(null); setSelected(slot); pendingFocus.current = slot; setFrameReq((n) => n + 1); focusNext("selected"); };
  useEffect(() => { scene.current?.focusSlot(selected, false); }, [selected]);

  // the 3D preview: the chosen kind and colour on the chosen free branch
  const draftTaken = draft.slot != null && bySlot.has(draft.slot);
  useEffect(() => {
    scene.current?.setPreview(draft.slot != null && !draftTaken ? draft.slot : null, draft.kind, hexToColor(draft.color));
  }, [draft.slot, draft.kind, draft.color, draftTaken, slots]);

  const visitorTabs: [Tab, string][] = [["hang", "Hang"], ["find", "Find"], ["wish", "Free wish"], ["refer", "Refer"], ["account", "Account"]];
  const toolTabs: [Tab, string][] = [["rules", "Rules & data"], ["export", "Export"], ...(!FIXTURE && (isOwner || isPending || isJudge) ? [["setup", isJudge ? "Judge tools" : "Owner tools"]] as [Tab, string][] : [])];
  const pickView = (v: ViewName, animate = true) => { setView(v); setSelected(null); scene.current?.setView(v, animate); };

  return (
    <div className={`app ${open ? "is-open" : "is-closed"}`}>
      <canvas ref={canvas} className="stage" aria-label="3D Christmas tree. Drag to orbit, pinch or scroll to zoom, tap an ornament to see it." />
      <header className="top">
        <div className="brand">
          <img src="./favicon.svg" width={28} height={28} alt="" />
          <h1>IMD Christmas Tree</h1>
        </div>
        <div className="top-actions">
          <a className="btn btn-ghost guide-link" href="#guide" onClick={(e) => { e.preventDefault(); onGuide(); }}>Guide</a>
          {FIXTURE ? <span className="pill fixture-pill">Fixture view</span> : <ConnectSheet wrongChain={wrongChain} chainName={rt.chain.name} onSwitch={doSwitch} switching={switching} />}
        </div>
      </header>
      <div className={viewsOpen ? "views menu-open" : "views"} role="group" aria-label="Camera view" data-testid="views">
        {/* phones held sideways show only this toggle; the four views and Reset open above it */}
        <button className="view views-toggle" aria-expanded={viewsOpen} aria-controls="view-list" onClick={() => setViewsOpen((v) => !v)} data-testid="views-toggle">
          View: {VIEWS.find(([id]) => id === view)?.[1] ?? "Front"} <span aria-hidden="true">{viewsOpen ? "▾" : "▴"}</span>
        </button>
        <div className="view-list" id="view-list">
          {VIEWS.map(([id, label]) => <button key={id} className={view === id ? "view on" : "view"} aria-pressed={view === id} onClick={() => { pickView(id); setViewsOpen(false); }}>{label}</button>)}
          <button className="view" onClick={() => { pickView("front", false); scene.current?.refit(); setViewsOpen(false); }} aria-label="Reset view">Reset</button>
        </div>
      </div>
      {switchError && <p className="toast" role="alert">{switchError}</p>}
      {FIXTURE && <p className="fixture" role="status" data-testid="fixture-banner">Fixture: {fixtureCount!.toLocaleString("en-US")} synthetic ornaments. Writes are off. Rendered: <span className="num" data-testid="rendered-count">{rendered == null ? "…" : rendered.toLocaleString("en-US")}</span></p>}
      {sceneMsg && <p className="scene-msg" role="status">{sceneMsg}</p>}
      {picking && <div className="pick-bar" role="group" aria-label="Choose a branch" data-testid="pick-bar">
        <span role="status" className={pickMsg ? "warn" : undefined}>{pickMsg || "Tap a gold marker on a branch. Drag or pinch to look around."}</span>
        <span className="pick-actions">
          <button className="btn btn-small" onClick={typeSlot} data-testid="type-slot">Type a slot</button>
          <button className="btn btn-small" onClick={() => finishPicking()}>Cancel</button>
        </span>
      </div>}

      <section className="panel" id="panel" aria-labelledby="panel-title" hidden={!open} data-testid="panel">
        <div className="panel-head">
          <h2 id="panel-title" ref={headingRef} tabIndex={-1}>{TAB_TITLES[tab]}</h2>
          <button className="x" aria-label="Close the panel" aria-controls="panel" aria-expanded={open} onClick={closePanel} data-testid="close-panel">×</button>
        </div>
        <nav className="tabs" aria-label="Visitor sections">
          {visitorTabs.map(([id, label]) => <button key={id} className={tab === id ? "tab on" : "tab"} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>{label}</button>)}
        </nav>
        {publicError && !tree && <p className="note err" role="alert">Chain read failed: {publicError} <button className="link" onClick={() => void refresh()}>Retry</button></p>}

        {choices && <section className="card" aria-label="Choose an ornament" data-testid="pick-choices">
          <div className="row-between"><h3>Which {picking ? "branch" : "ornament"}?</h3><button className="x" aria-label="Close the choices" onClick={() => setChoices(null)}>×</button></div>
          <p className="note">Your tap touched {choices.length} {picking ? "free branches" : "ornaments"}. Choose one.</p>
          <div className="choices">{choices.map((slot) => {
            const o = bySlot.get(slot);
            return <button key={slot} className="btn" onClick={() => {
              setChoices(null);
              if (picking) pickBranch(slot); else showOrnament(slot);
            }}>
              {o && <span className="swatch" style={{ background: colorToHex(o.color) }} />}Slot {slot}{o ? ` · ${KINDS[o.kind - 1]?.name ?? o.kind}` : picking ? " · free" : ""}
            </button>;
          })}</div>
        </section>}
        {sel && <SelectedCard o={sel} rt={rt} onClose={() => setSelected(null)} />}
        {tx && <TxStatus tx={tx} rt={rt} onClose={() => setTx(null)} busy={busy} />}

        {tab === "hang" && <HangPanel rt={rt} tree={tree} slots={slots} ready={ready} isConnected={isConnected} wrongChain={wrongChain} slotVerified={slotVerified}
          draft={draft} setDraft={setDraft} taken={draftTaken} startPicking={startPicking} picking={picking} focus={(n) => { setSelected(n); scene.current?.focusSlot(n); }}
          refCheck={refCheck} setRefCheck={setRefCheck} retryRef={retryRef} refEdit={refEdit} setRefEdit={setRefEdit} removeRef={removeRef} badRef={badRef} busy={busy} address={address} client={client} run={run} />}
        {tab === "find" && <FindPanel tree={tree} acct={acct} acctError={accountError} onRetry={retryAccount} isConnected={!FIXTURE && isConnected} go={go} />}
        {tab === "wish" && <WishPanel tree={tree} acct={acct} ready={ready} busy={busy} run={run} wish={draft.freeWish} setWish={(freeWish) => setDraft({ freeWish })} />}
        {tab === "refer" && <ReferPanel rt={rt} client={client} tree={tree} acct={acct} acctError={accountError} onRetry={retryAccount} address={isConnected ? address : undefined} draft={draft} refEdit={refEdit} removeRef={removeRef} retryRef={retryRef} refCheck={refCheck} />}
        {tab === "account" && <AccountPanel tree={tree} acct={acct} error={accountError} onRetry={retryAccount} ready={ready} isConnected={!FIXTURE && isConnected} busy={busy} run={run} />}
        {tab === "rules" && (FIXTURE ? <section><p className="note">Fixture view: the contract is not read here. Open the site without <span className="mono">?fixture</span> to see the live terms.</p></section> : <RulesPanel rt={rt} tree={tree} slots={slots} slotVerified={slotVerified} />)}
        {tab === "setup" && tree && <SetupPanel tree={tree} ready={ready} busy={busy} run={run} isOwner={isOwner} isPending={isPending} isJudge={isJudge} />}
        {tab === "export" && <ExportPanel rt={rt} client={client} tree={tree} />}

        <nav className="tools" aria-label="Public data and tools">
          <span className="hint">Public data and tools</span>
          <div className="tools-row">{toolTabs.map(([id, label]) => <button key={id} className={tab === id ? "tab on" : "tab"} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>{label}</button>)}
            <a className="tab" href="#guide" onClick={(e) => { e.preventDefault(); onGuide(); }}>Guide</a></div>
        </nav>
        <footer className="foot">
          {tree && !FIXTURE && <p>Confirmed state at block <a href={`${rt.explorer}/block/${tree.blockNumber}`} target="_blank" rel="noreferrer">{tree.blockNumber.toString()}</a> on {rt.chain.name}. Contract <a className="mono" href={`${rt.explorer}/address/${rt.address}`} target="_blank" rel="noreferrer">{short(rt.address)}</a>.</p>}
          <p>Tree: <a href={MODEL_CREDIT.url} target="_blank" rel="noreferrer">{MODEL_CREDIT.title} by {MODEL_CREDIT.author}</a>, <a href={MODEL_CREDIT.licenseUrl} target="_blank" rel="noreferrer">{MODEL_CREDIT.license}</a>. Modified: compressed, textures re-encoded to WebP, simplified for distance, recoloured, ornaments added. Courtyard and frogs are original. <a href={NOTICES_URL}>Asset and software notices</a>. Test ETH only; no guaranteed returns.</p>
        </footer>
      </section>

      <div className="dock">
        <GiftStrip state={{ tree, error: publicError, lastOk, fixture: FIXTURE }} onRetry={() => void refresh(true)} chainName={rt.chain.name} />
        {!open && <div className="dock-actions">
          <button ref={openBtnRef} className="btn btn-primary" aria-controls="panel" aria-expanded={false} onClick={() => openPanel("hang")} data-testid="open-panel">
            {draft.slot != null ? `Continue: slot ${draft.slot}` : "Hang an ornament"}
          </button>
          <button className="btn" aria-controls="panel" aria-expanded={false} onClick={() => openPanel(tab === "hang" ? "find" : tab)}>{tab === "hang" ? "Find" : TAB_TITLES[tab].split(" ")[0]}</button>
        </div>}
      </div>
    </div>
  );
}

function reasonFor(conds: [boolean, string][]) { return conds.find(([bad]) => bad)?.[1] ?? null; }

/** One line about the incoming referrer, from the contract's eligibility rule. */
export function refStatusText(ref: string, check: RefCheck | null, fixture = FIXTURE): { text: string; tone: "ok" | "warn" | "muted" } {
  if (!ref) return { text: "No referrer. 85% of the price goes to the gift pool.", tone: "muted" };
  if (!validAddress(ref)) return { text: "Not a valid address. Remove it or enter a full 0x address.", tone: "warn" };
  if (fixture) return { text: "Fixture view: referrers are not checked.", tone: "muted" };
  if (!check) return { text: "Checking whether this referrer owns an ornament…", tone: "muted" };
  switch (check.status) {
    case "eligible": return { text: `Eligible: owns ${check.owned} ornament${check.owned === 1 ? "" : "s"}. They receive 25%; the gift pool 60%.`, tone: "ok" };
    case "self": return { text: "That is your own address. Self-referral is invalid, so 85% would go to gifts.", tone: "warn" };
    case "no-ornament": return { text: "Not eligible yet: this address owns no ornament. Its 25% would go to the gift pool.", tone: "warn" };
    case "error": return { text: "Couldn’t verify this referrer's eligibility, so no split is quoted. Retry the check or remove the referrer.", tone: "warn" };
  }
}

export type RefState = "none" | "invalid" | "fixture" | "checking" | "error" | "eligible" | "ineligible";
/** Which referral split applies. `gift` is quoted only once eligibility has resolved. */
export function refSplit(ref: string, check: RefCheck | null, fixture = FIXTURE): { state: RefState; gift: 60 | 85 | null } {
  if (!ref) return { state: "none", gift: 85 };
  if (!validAddress(ref)) return { state: "invalid", gift: null };
  if (fixture) return { state: "fixture", gift: null };
  if (!check) return { state: "checking", gift: null };
  if (check.status === "error") return { state: "error", gift: null };
  return check.status === "eligible" ? { state: "eligible", gift: 60 } : { state: "ineligible", gift: 85 };
}

function HangPanel(p: {
  rt: Runtime; tree: TreeState | null; slots: LoadedSlots | null; ready: boolean; isConnected: boolean; wrongChain: boolean; slotVerified: boolean;
  draft: Draft; setDraft: (d: Partial<Draft>) => void; taken: boolean; startPicking: () => void; picking: boolean; focus: (n: number) => void;
  refCheck: RefCheck | null; setRefCheck: (r: RefCheck) => void; retryRef: () => void; refEdit: string; setRefEdit: (v: string) => void; removeRef: () => void;
  badRef: string | null; busy: boolean; address?: Address; client: PublicClient; run: (r: TxRequest) => Promise<void>;
}) {
  const { draft, setDraft } = p;
  const [slotText, setSlotText] = useState(draft.slot != null ? String(draft.slot) : "");
  const refText = p.refEdit;
  /** An edit that is not a full address: shown, never applied, and it blocks Buy until fixed or removed. */
  const refEditBad = refText !== draft.ref;
  const advancedRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (refEditBad && advancedRef.current) advancedRef.current.open = true; }, [refEditBad]);
  useEffect(() => { setSlotText((t) => (draft.slot != null ? String(draft.slot) : parseSlot(t) != null ? "" : t)); }, [draft.slot]);
  const typed = parseSlot(slotText);
  const slotBad = slotText.trim() !== "" && typed == null;
  const bytes = utf8Bytes(draft.wish);
  const price = p.tree?.prices[draft.kind - 1];
  const kindInfo = KINDS[draft.kind - 1];
  const refBad = draft.ref !== "" && !validAddress(draft.ref);
  const refEligible = p.refCheck?.status === "eligible";
  const split = refSplit(draft.ref, p.refCheck);
  const refLine = refStatusText(draft.ref, p.refCheck);
  const allTaken = p.tree != null && p.tree.ornamentCount >= 10000n;
  const [checkErr, setCheckErr] = useState("");
  const [raceMsg, setRaceMsg] = useState("");

  const releaseClosed = !canDispatch("buy", FIXTURE);
  const reason = reasonFor([
    [!p.isConnected, "Connect a wallet to buy."],
    [p.wrongChain, `Switch your wallet to ${p.rt.chain.name}.`],
    [!p.slotVerified, "This site's slot file does not match the contract's slot commitment, so purchases stay off."],
    [draft.slot == null, "Choose a branch on the tree."],
    [p.taken, "That branch is taken. Choose another."],
    [bytes > 280, "Shorten the wish to 280 bytes or less."],
    [refBad || refEditBad, "Your referrer edit is not a full 0x address, so it is not applied. Fix it in Advanced or remove the referrer."],
    [split.state === "checking", "Checking the referrer's eligibility…"],
    [split.state === "error", "Couldn’t verify the referrer's eligibility. Retry the check or remove the referrer."],
    [!p.ready, "Waiting for the wallet…"],
  ]);

  // One availability check at a time; any change to what the purchase would send invalidates it.
  const [checking, setChecking] = useState(false);
  const checkSeq = useRef(0);
  const inFlight = useRef(false);
  const invalidateCheck = () => { checkSeq.current++; inFlight.current = false; setChecking(false); };
  useEffect(() => invalidateCheck, [draft.slot, draft.kind, draft.color, draft.wish, draft.ref]);
  const latest = useRef({ draft, reason, busy: p.busy, run: p.run });
  latest.current = { draft, reason, busy: p.busy, run: p.run };

  const buy = async () => {
    const slot = draft.slot;
    if (releaseClosed || inFlight.current || checking || p.busy || reason || slot == null || price == null) return;
    const req = { ...draft };
    const seq = ++checkSeq.current;
    inFlight.current = true; setCheckErr(""); setRaceMsg(""); setChecking(true);
    // read the slot and the referrer again right before signing
    let fresh: readonly [Address];
    let refNow: RefCheck | null = null;
    try {
      fresh = (await p.client.readContract({ address: p.rt.address, abi: p.rt.abi, functionName: "ornaments", args: [slot] } as never)) as readonly [Address];
      if (req.ref) refNow = await checkReferrer(p.client, p.rt, req.ref as Address, p.address);
    } catch { if (seq === checkSeq.current) { inFlight.current = false; setChecking(false); setCheckErr("Could not check this branch. Try again."); } return; }
    const now = latest.current;
    if (seq !== checkSeq.current) return;
    inFlight.current = false; setChecking(false);
    if (now.reason || now.busy || JSON.stringify(now.draft) !== JSON.stringify(req)) return;
    if (fresh[0] !== ZERO) { setRaceMsg("Someone just took this branch. Choose another."); return; }
    if (refNow?.status === "error") { setCheckErr("Couldn’t verify the referrer's eligibility. Try again or remove the referrer."); return; }
    if (refNow && (refNow.status === "eligible") !== refEligible) {
      // the split changed since the summary was shown: show the fresh one and ask again
      p.setRefCheck(refNow);
      setRaceMsg(refNow.status === "eligible"
        ? "Your referrer is now eligible: 25% to them, 60% to gifts. Check the summary and press Buy again."
        : "Your referrer is no longer eligible: their 25% goes to gifts (85%). Check the summary and press Buy again.");
      return;
    }
    await now.run({ label: `Buy ${kindInfo.name.toLowerCase()} for slot ${slot}`, functionName: "buy", args: [slot, req.kind, hexToColor(req.color), req.wish, req.ref === "" ? ZERO : req.ref], value: price });
  };

  const refSummary: Record<RefState, string> = { none: "None", invalid: "Not applied", fixture: "not checked in the fixture", checking: "checking eligibility", error: "couldn’t verify eligibility", eligible: "eligible, receives 25%", ineligible: "not credited" };
  return (
    <section aria-label="Hang an ornament" className="hang">
      <fieldset className="kinds">
        <legend>Ornament</legend>
        <div className="kind-grid">
          {KINDS.map((k) => (
            <label key={k.kind} className={draft.kind === k.kind ? "kind on" : "kind"} data-testid={`kind-${k.kind}`}>
              <input type="radio" name="kind" value={k.kind} checked={draft.kind === k.kind} onChange={() => setDraft({ kind: k.kind })} className="sr-only" />
              <OrnamentIcon kind={k.kind} color={draft.color} size={40} />
              <span className="kind-name">{k.name}</span>
              <span className="kind-price num">{k.eth} ETH</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="colors">
        <legend>{draft.kind === 5 ? "Accent colour (hat and bow tie)" : "Colour"}</legend>
        <div className="swatches">
          {SWATCHES.map(([hex, name]) => (
            <label key={hex} className={draft.color === hex ? "sw on" : "sw"} title={name}>
              <input type="radio" name="color" value={hex} checked={draft.color === hex} onChange={() => setDraft({ color: hex })} className="sr-only" />
              <span className="sw-dot" style={{ background: hex }} aria-hidden="true" /><span className="sr-only">{name}</span>
            </label>
          ))}
          <label className="sw custom" title="Custom colour"><span className="sr-only">Custom colour</span>
            <input type="color" value={draft.color} onChange={(e) => setDraft({ color: e.target.value })} />
          </label>
        </div>
      </fieldset>

      <div className="branch">
        <span className="field-label">Branch</span>
        {draft.slot == null
          ? <button className="btn wide" onClick={p.startPicking} disabled={!p.slots || p.picking || allTaken} data-testid="choose-branch" data-focus="branch">{allTaken ? "All 10,000 branches are taken" : p.picking ? "Choosing on the tree…" : "Choose a branch on the tree"}</button>
          : <div className="branch-row">
              <button className="link" onClick={() => p.focus(draft.slot!)} data-focus="branch">Slot {draft.slot}</button>
              <span className={p.taken ? "hint warn" : "hint"} role="status">{p.taken ? "taken, choose another" : p.tree ? "free, preview on the tree" : "selected"}</span>
              <span className="branch-actions">
                <button className="btn btn-small" onClick={p.startPicking} disabled={!p.slots || p.picking || allTaken}>Change</button>
                <button className="btn btn-small btn-ghost" onClick={() => setDraft({ slot: null })} aria-label="Clear the chosen branch">Clear</button>
              </span>
            </div>}
      </div>

      <label className="wish-field"><span className="label-line">Wish <span className="hint">optional, public forever, {bytes}/280 bytes</span></span>
        <textarea rows={2} value={draft.wish} onChange={(e) => setDraft({ wish: e.target.value })} placeholder="May everyone get home safe this winter" aria-invalid={bytes > 280} enterKeyHint="done" />
      </label>

      <div className={`ref-line ${refEditBad ? "warn" : refLine.tone}`} data-testid="ref-line">
        {draft.ref && validAddress(draft.ref) ? <>Referred by <span className="mono">{short(draft.ref)}</span>. </> : null}
        <span role="status">{p.badRef && !draft.ref ? `The link's referrer “${p.badRef.slice(0, 20)}” is not an address and was ignored. ` : ""}{refLine.text}
          {refEditBad ? ` Your edit “${refText.slice(0, 20)}${refText.length > 20 ? "…" : ""}” is not a full address and is not applied.` : ""}</span>
        {split.state === "error" && <> <button className="link" onClick={p.retryRef}>Retry check</button></>}
        {(draft.ref || refEditBad) && <> <button className="link" onClick={p.removeRef} data-testid="remove-ref">Remove</button></>}
      </div>

      <details className="advanced" id="advanced" ref={advancedRef}>
        <summary>Advanced: slot number and referrer</summary>
        <label>Slot number
          <input id="slot-input" inputMode="numeric" value={slotText} placeholder="0–9999" aria-invalid={slotBad} enterKeyHint="done" data-testid="slot-input" onChange={(e) => {
            invalidateCheck(); setSlotText(e.target.value); setRaceMsg(""); setCheckErr("");
            const n = parseSlot(e.target.value);
            setDraft({ slot: n });
            if (n != null) p.focus(n);
          }} />
        </label>
        {slotBad && <p className="note err" role="alert">Enter a slot from 0 to 9999.</p>}
        <label>Referrer address <span className="hint">must already own an ornament; not you</span>
          <input value={refText} onChange={(e) => { const v = e.target.value.trim(); p.setRefEdit(v); if (v === "" || validAddress(v)) setDraft({ ref: v }); }}
            placeholder="0x…" spellCheck={false} autoCapitalize="off" autoComplete="off" aria-invalid={refText !== "" && !validAddress(refText)} data-testid="ref-input" />
        </label>
        {refText !== "" && !validAddress(refText) && <p className="note err" role="alert">Enter a full 0x address (42 characters).</p>}
      </details>

      <section className="summary" aria-label="Summary">
        <h3>Summary</h3>
        <dl className="facts">
          <dt>Ornament</dt><dd>{kindInfo.name} <span className="swatch" style={{ background: draft.color }} /> <span className="mono">{draft.color}</span></dd>
          <dt>Branch</dt><dd>{draft.slot == null ? "Not chosen" : `Slot ${draft.slot}`}</dd>
          <dt>Wish</dt><dd className="clip">{draft.wish.trim() ? draft.wish : "None"}</dd>
          <dt>Referrer</dt><dd data-testid="summary-ref">{draft.ref && validAddress(draft.ref) ? `${short(draft.ref)} (${refSummary[split.state]})` : "None"}{refEditBad ? "; edit not applied" : ""}</dd>
          <dt>Price</dt><dd><strong className="num">{price == null ? `${kindInfo.eth} ETH` : formatEth(price)}</strong> plus gas, {p.rt.chain.name} test ETH</dd>
          <dt>Gift pool gets</dt><dd className="num" data-testid="summary-gift">{split.gift == null
            ? split.state === "error" ? "Couldn’t verify eligibility" : split.state === "fixture" ? "60% or 85%, by referrer" : "Checking eligibility"
            : `${split.gift}%${price != null ? ` (${formatEth((price * BigInt(split.gift)) / 100n)})` : ""}`}</dd>
        </dl>
        {checkErr ? <p id="buy-note" className="note flush err" role="alert">{checkErr}</p>
          : <p id="buy-note" className="note flush" role="status">{checking ? "Checking the branch and referrer…" : releaseClosed ? RELEASE_CLOSED_BUY_NOTE : raceMsg || reason || "Your address, ornament and wish are public and permanent."}</p>}
        <button className="btn btn-primary wide" disabled={releaseClosed || !!reason || p.busy || checking} onClick={buy} aria-describedby="buy-note" data-testid="buy">
          {releaseClosed ? "Sales closed" : `Buy for ${price == null ? `${kindInfo.eth} ETH` : formatEth(price)}`}
        </button>
      </section>
    </section>
  );
}

export function ReferPanel({ rt, client, tree, acct, acctError, onRetry, address, draft, refEdit, removeRef, retryRef, refCheck }: {
  rt: Runtime; client: PublicClient; tree: TreeState | null; acct: AccountState | null; acctError: string | null; onRetry: () => void; address?: Address; draft: Draft;
  refEdit: string; removeRef: () => void; retryRef: () => void; refCheck: RefCheck | null;
}) {
  const [copied, setCopied] = useState("");
  const earn = useReferralEarnings(rt, address, tree);
  const link = address ? referralLink(address) : "";
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied("Link copied."); }
    catch { setCopied("Copy failed. Select the link and copy it."); }
  };
  // Share uses the system share sheet where there is one; elsewhere it copies the link and says so
  const copyForShare = async () => {
    try { await navigator.clipboard.writeText(link); setCopied("Referral link copied. Paste it where you want to share."); }
    catch { setCopied("Copy failed. Select the link and copy it."); }
  };
  const share = async () => {
    if (typeof navigator.share !== "function") { await copyForShare(); return; }
    try { await navigator.share({ title: "IMD Christmas Tree", text: "Hang an ornament with a wish on the shared tree.", url: link }); setCopied(""); }
    catch (e) { if ((e as Error).name !== "AbortError") await copyForShare(); }
  };
  const incoming = refStatusText(draft.ref, refCheck);
  return (
    <section aria-label="Referrals" className="refer">
      {!address ? <p className="note">Connect a wallet to get your referral link.</p> : <>
        <label>My referral link
          <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} className="mono" data-testid="my-ref-link" />
        </label>
        <div className="row-gap">
          <button className="btn btn-primary" onClick={copy} data-testid="copy-ref">Copy</button>
          <button className="btn" onClick={share} data-testid="share-ref">Share</button>
          <span className="note flush" role="status">{copied}</span>
        </div>
        <p className={acct && acct.slots.length > 0 ? "note ok" : "note"} data-testid="ref-eligibility">
          {acctError ? <>Couldn’t read your ornaments: {acctError} <button className="link" onClick={onRetry}>Retry</button></> : !acct ? "Checking your eligibility…" : acct.slots.length > 0
            ? `Eligible: you own ${acct.slots.length} ornament${acct.slots.length === 1 ? "" : "s"}. Purchases through your link credit you 25%.`
            : "Not eligible yet: you need to own an ornament first. Until then, purchases through your link send the 25% to the gift pool."}
        </p>
        <h3>Earnings</h3>
        <dl className="facts">
          <dt>Referral credits, lifetime</dt><dd className="num" data-testid="ref-earnings"><EarningsValue e={earn.state} fixture={FIXTURE} /></dd>
          <dt>Claimable now</dt><dd className="num">{acct ? formatEth(acct.claimable, 18) : acctError ? <span className="warn">Couldn’t read</span> : "Reading…"}</dd>
        </dl>
        <EarningsStatus e={earn.state} onRetry={earn.retry} />
        <p className="hint">Referral credits count only the 25% credits from purchases that named you, up to the confirmed block. Claimable now is your whole personal credit: referrals, any winnings and credited refunds, minus what you already claimed.</p>
      </>}
      <h3>Who referred you</h3>
      <p className={`note ${incoming.tone}`}>{draft.ref && validAddress(draft.ref) ? <>Referrer <span className="mono">{short(draft.ref)}</span>. </> : null}{incoming.text}
        {refEdit !== draft.ref ? " Your edit in Hang → Advanced is not a full address and is not applied." : ""}</p>
      <div className="row-gap">
        {refSplit(draft.ref, refCheck).state === "error" && <button className="btn btn-small" onClick={retryRef}>Retry check</button>}
        {(draft.ref || refEdit !== draft.ref) && <button className="btn btn-small" onClick={removeRef}>Remove referrer</button>}
      </div>
      <p className="hint">To change it, open Hang, then Advanced, and enter another address. It is checked again right before you sign.</p>
    </section>
  );
}

/**
 * Room for the compact camera menu, which opens upward from its toggle on short landscape screens:
 * from the bottom of the header to 4 px above the toggle, less an 8 px margin. Stored as
 * --views-room, the menu's max-height; its list scrolls when the five options need more.
 */
function sizeViewsMenu() {
  const top = document.querySelector<HTMLElement>(".top"), views = document.querySelector<HTMLElement>(".views");
  if (!views) return;
  const room = Math.floor(views.getBoundingClientRect().top - 4 - (top?.getBoundingClientRect().bottom ?? 0) - 8);
  document.documentElement.style.setProperty("--views-room", `${Math.max(88, room)}px`);
}

/**
 * One wallet's referral credits, scanned from OrnamentBought logs (see referrals.ts). The tracker is
 * replaced, and its scan stopped, when the wallet, chain or contract changes; a newer confirmed
 * block only asks the running tracker to catch up, so a slow scan is never restarted.
 */
export function useReferralEarnings(rt: Runtime, address: Address | undefined, tree: TreeState | null) {
  const idle: EarningsState = { status: "idle", verified: null, verifiedHash: null, target: null, progress: null, error: null };
  const [state, setState] = useState<EarningsState>(idle);
  const tracker = useRef<EarningsTracker | null>(null);
  const prices = tree?.prices;
  const havePrices = !!prices;
  const key = !FIXTURE && address ? cacheKey(rt.chain.id, rt.address, address) : null;
  useEffect(() => {
    setState(idle);
    if (!key || !address || !prices) return;
    const t = new EarningsTracker({ rpcUrls: rt.rpcUrls, contract: rt.address, referrer: address, store: localStore(), key, prices, onChange: (s) => { if (!t.stopped) setState(s); } });
    tracker.current = t;
    setState(t.state);
    return () => { t.stop(); if (tracker.current === t) tracker.current = null; };
    // prices are fixed by the contract; only their arrival matters here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, havePrices, rt]);
  const block = tree?.blockNumber, hash = tree?.blockHash;
  useEffect(() => { if (block != null && hash) tracker.current?.request(block, hash); }, [block, hash, key, havePrices]);
  const retry = useCallback(() => tracker.current?.retry(), []);
  return { state, retry };
}

function EarningsValue({ e, fixture }: { e: EarningsState; fixture: boolean }) {
  if (fixture) return <>Not read in fixtures</>;
  const v = e.verified;
  if (!v) return e.status === "error" ? <span className="warn">Unavailable</span> : <>Reading…</>;
  return <>{formatEth(v.total, 18)} from {v.count} purchase{v.count === 1 ? "" : "s"}</>;
}

/** Progress, staleness and failure of the referral scan, with the block every figure is verified at. */
export function EarningsStatus({ e, onRetry }: { e: EarningsState; onRetry: () => void }) {
  const v = e.verified;
  const stale = !!v && e.target != null && v.block < e.target;
  const pct = e.progress && e.progress.to >= e.progress.from
    ? Math.min(100, Math.floor(Number(e.progress.cursor - e.progress.from) * 100 / Math.max(1, Number(e.progress.to - e.progress.from + 1n)))) : 0;
  let text: React.ReactNode = null, tone = "note flush";
  if (e.status === "scanning") text = <>{v ? `Last verified at block ${v.block}. ` : ""}Reading purchase logs{e.target != null ? ` to block ${e.target}` : ""}: <span className="num">{pct}%</span></>;
  else if (e.status === "error") {
    tone = "note flush warn";
    text = <>{v ? `Stale: last verified at block ${v.block}. ` : "Unavailable: no verified total yet, so none is shown. "}Couldn’t finish reading referral history. {e.error} <button className="link" onClick={onRetry} data-testid="ref-retry">Retry</button></>;
  } else if (e.status === "idle" && v) text = `Last verified at block ${v.block}; not yet re-checked against the current chain.`;
  else if (e.status === "ok" && v) text = stale ? `Stale: verified at block ${v.block}, newer blocks pending.` : `Verified at confirmed block ${v.block}.`;
  if (!text) return null;
  return <>
    <p className={tone} role="status" aria-live="polite" data-testid="ref-earnings-status">{text}</p>
    {e.status === "scanning" && <progress className="scan" max={100} value={pct} aria-label="Referral history read" />}
  </>;
}

function SelectedCard({ o, rt, onClose }: { o: Ornament; rt: Runtime; onClose: () => void }) {
  return (
    <section className="card" aria-label={`Ornament in slot ${o.slot}`}>
      <div className="row-between"><h2 tabIndex={-1} data-focus="selected">Slot {o.slot}</h2><button className="x" aria-label="Close ornament details" onClick={onClose}>×</button></div>
      <dl className="facts">
        <dt>Type</dt><dd>{KINDS[o.kind - 1]?.name ?? o.kind}</dd>
        <dt>Color</dt><dd><span className="swatch" style={{ background: colorToHex(o.color) }} /> {colorToHex(o.color)}</dd>
        <dt>Owner</dt><dd>{FIXTURE ? "Synthetic fixture" : <a className="mono" href={`${rt.explorer}/address/${o.owner}`} target="_blank" rel="noreferrer">{short(o.owner)}</a>}</dd>
      </dl>
      {/* plain text only: React escapes it */}
      <p className="wish">{o.wish ? o.wish : "No wish on this ornament."}</p>
    </section>
  );
}

function TxStatus({ tx, rt, onClose, busy }: { tx: TxPhase; rt: Runtime; onClose: () => void; busy: boolean }) {
  const link = "hash" in tx ? <a href={`${rt.explorer}/tx/${tx.hash}`} target="_blank" rel="noreferrer">View transaction</a> : null;
  let body: React.ReactNode;
  switch (tx.phase) {
    case "simulating": body = "Checking the transaction against current chain state…"; break;
    case "signing": body = "Confirm in your wallet."; break;
    case "pending": body = <>Waiting for the receipt. {link}</>; break;
    case "replaced": body = tx.reason === "repriced"
      ? <>Your wallet sped up the transaction. Waiting for its receipt. {link}</>
      : <>Your wallet {tx.reason === "cancelled" ? "cancelled" : "replaced"} the transaction. Waiting for that to confirm. {link}</>; break;
    case "cancelled": body = <>{tx.message} Confirmed in block {tx.block.toString()}. <a href={`${rt.explorer}/tx/${tx.hash}`} target="_blank" rel="noreferrer">View the {tx.message.includes("cancelled") ? "cancellation" : "replacement"}</a></>; break;
    case "done": body = <><ul>{tx.summary.map((s, i) => <li key={i}>{s}</li>)}</ul>Confirmed in block {tx.block.toString()}. {link}</>; break;
    case "reverted": body = <>The transaction reverted in block {tx.block.toString()}. Nothing changed. {link}</>; break;
    case "error": body = tx.message; break;
  }
  return (
    <section className={`card tx ${tx.phase}`} role="status" aria-live="polite">
      <div className="row-between"><h2>{tx.label}</h2>{!busy && <button className="x" aria-label="Dismiss" onClick={onClose}>×</button>}</div>
      <div>{body}</div>
    </section>
  );
}

function FindPanel({ tree, acct, acctError, onRetry, isConnected, go }: { tree: TreeState | null; acct: AccountState | null; acctError: string | null; onRetry: () => void; isConnected: boolean; go: (n: number) => void }) {
  const [q, setQ] = useState("");
  const results = useMemo(() => {
    if (!tree || q.trim() === "") return [];
    const s = q.trim().toLowerCase();
    if (/^\d+$/.test(s)) return tree.ornaments.filter((o) => o.slot === Number(s));
    return tree.ornaments.filter((o) => o.owner.toLowerCase().includes(s) || o.wish.toLowerCase().includes(s)).slice(0, 30);
  }, [tree, q]);
  return (
    <section aria-labelledby="find-h">
      <h2 className="sr-only" id="find-h">Find an ornament</h2>
      <label>Slot number, owner address or wish text<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="1234" /></label>
      {q && <p className="hint" role="status">{results.length} found</p>}
      <ul className="list">{results.map((o) => <li key={o.slot}><button className="link" onClick={() => go(o.slot)}>Slot {o.slot}</button> {KINDS[o.kind - 1]?.name} · {short(o.owner)}</li>)}</ul>
      <h3>Find my ornaments</h3>
      {!isConnected ? <p className="note">Connect a wallet to list your ornaments.</p>
        : acctError ? <p className="note err" role="alert">Couldn’t read your ornaments: {acctError} <button className="link" onClick={onRetry}>Retry</button></p>
        : !acct ? <p className="note">Reading…</p>
        : acct.slots.length === 0 ? <p className="note">This wallet has no confirmed ornaments.</p>
        : <ul className="list">{acct.slots.map((s) => <li key={s}><button className="link" onClick={() => go(s)}>Slot {s}</button></li>)}</ul>}
    </section>
  );
}

function WishPanel({ tree, acct, ready, busy, run, wish, setWish }: { tree: TreeState | null; acct: AccountState | null; ready: boolean; busy: boolean; run: (r: TxRequest) => Promise<void>; wish: string; setWish: (w: string) => void }) {
  const bytes = utf8Bytes(wish);
  const reason = reasonFor([
    [!canDispatch("submitWish", FIXTURE), RELEASE_CLOSED_NOTE],
    [!ready, "Connect a wallet on the right network to enter a wish."],
    [!!acct?.hasWish, "This address already has a judged wish. Each address gets one."],
    [wish.trim() === "", "Write a wish first."],
    [bytes > 280, "Shorten the wish to 280 bytes or less."],
  ]);
  return (
    <section aria-labelledby="wish-h">
      <h2 className="sr-only" id="wish-h">Enter a free wish</h2>
      <p>No ETH, just gas. One judged wish per address, free or paid; both are equally eligible. {tree && <>Entries so far: <span className="num">{tree.wishCount.toString()}</span>.</>}</p>
      <label>Wish <span className="hint">{bytes}/280 bytes</span><textarea rows={3} value={wish} onChange={(e) => setWish(e.target.value)} aria-invalid={bytes > 280} /></label>
      <button className="btn btn-primary wide" disabled={!!reason || busy} onClick={() => run({ label: "Enter free wish", functionName: "submitWish", args: [wish] })}>Enter wish</button>
      <p className="note" role="status">{reason ?? "Your wish and address are public and permanent. Do not include private information."}</p>
    </section>
  );
}

function AccountPanel({ tree, acct, error, onRetry, ready, isConnected, busy, run }: { tree: TreeState | null; acct: AccountState | null; error: string | null; onRetry: () => void; ready: boolean; isConnected: boolean; busy: boolean; run: (r: TxRequest) => Promise<void> }) {
  if (!isConnected) return <section><h2 className="sr-only">Your balances</h2><p className="note">Connect a wallet to see claimable credit and refunds.</p></section>;
  if (error && !acct) return <section><h2 className="sr-only">Your balances</h2><p className="note err" role="alert" data-testid="account-error">Couldn’t read your wallet's balances: {error}</p><button className="btn wide" onClick={onRetry}>Retry</button></section>;
  if (!acct || !tree) return <section><h2 className="sr-only">Your balances</h2><p className="note">Reading…</p></section>;
  const { refundable: refundableNow, contingent } = refundAmounts(tree, acct.contribution);
  const refundReason = reasonFor([
    [tree.outcome === 1, "The gift pool was settled. Gift refunds are closed."],
    [acct.contribution === 0n, "You have no gift contribution to refund."],
    [refundableNow === 0n, "Refunds depend on the V1 rule and the confirmed outcome. See Rules."],
  ]);
  return (
    <section aria-labelledby="acct-h" className="account-balances">
      <h2 className="sr-only" id="acct-h">Your balances</h2>
      <p className="hint">Read at block {tree.blockNumber.toString()}.</p>
      <dl className="facts">
        <dt>Wallet</dt><dd className="num">{formatEth(acct.balance, 18)}</dd>
        <dt>Claimable now</dt><dd className="num">{formatEth(acct.claimable, 18)}</dd>
        <dt>Contingent refund</dt><dd className="num" data-testid="contingent">{formatEth(contingent, 18)}</dd>
        <dt>Refundable now</dt><dd className="num" data-testid="refundable">{formatEth(refundableNow, 18)}</dd>
        <dt>Judged wish</dt><dd>{acct.hasWish ? "Entered" : "None yet"}</dd>
      </dl>
      <p className="hint">Refunds return gifts only: the 60% (or 85% with no eligible referrer) of each purchase that went to the gift pool. Referral credit and the 15% fees are not refunded.</p>
      <button className="btn btn-primary wide" disabled={!ready || busy || acct.claimable === 0n} onClick={() => run({ label: "Claim balance", functionName: "claim" })}>Claim {formatEth(acct.claimable, 18)}</button>
      <p className="note">{acct.claimable === 0n ? "Nothing to claim. Referral credit, winnings and credited refunds collect here." : "Sends your whole credit to this wallet."}</p>
      <button className="btn wide" disabled={!ready || busy || !!refundReason} onClick={() => run({ label: "Request refund", functionName: "refund" })}>Request refund of {formatEth(refundableNow, 18)}</button>
      <p className="note">{refundReason ?? "Credits your gift contribution back to Claimable. Then claim it."}</p>
    </section>
  );
}

const unset = (label: string) => <span className="unset">{label}</span>;

function RulesPanel({ rt, tree, slots, slotVerified }: { rt: Runtime; tree: TreeState | null; slots: LoadedSlots | null; slotVerified: boolean }) {
  if (!tree) return <section><h2 className="sr-only">Rules and configuration</h2><p className="note">Reading…</p></section>;
  const outcome = ["Pending", "Settled", "Refunding"][tree.outcome] ?? String(tree.outcome);
  const shareSum = tree.shares.reduce((a, b) => a + b, 0);
  const reserved = tree.treasury + tree.totalClaimable;
  return (
    <section aria-labelledby="rules-h">
      <h2 className="sr-only" id="rules-h">Rules and configuration</h2>
      <p>V1 state at block {tree.blockNumber.toString()} ({formatUtc(tree.blockTime)}). {tree.launched ? "Entry and judging terms were frozen by launch." : "The owner may configure the entry and judging terms before launch."} Ownership can transfer; the fee beneficiary is immutable.</p>
      <p>{RELEASE_CLOSED} Owner approval of the published terms is pending for this release.</p>

      <h3>Terms</h3>
      <dl className="facts">
        <dt>Deadline (UTC)</dt><dd>{tree.deadline === 0n ? unset("Not set (0)") : formatUtc(tree.deadline)}</dd>
        <dt>Judge</dt><dd className="mono">{tree.judge === ZERO ? unset("Not set (zero address)") : <a href={`${rt.explorer}/address/${tree.judge}`} target="_blank" rel="noreferrer">{short(tree.judge)}</a>}</dd>
        <dt>Winner shares</dt><dd>{shareSum === 0 ? unset("Not set (all ten are 0)") : <ol className="shares">{tree.shares.map((x, i) => <li key={i} className="num">{(x / 100).toFixed(2)}%</li>)}</ol>}</dd>
        <dt>Settlement window</dt><dd>{tree.settlementWindow === 0n ? unset("Not set (0)") : formatDuration(tree.settlementWindow)}</dd>
        <dt>Settlement end</dt><dd>{tree.deadline === 0n || tree.settlementWindow === 0n ? unset("Not set") : formatUtc(tree.settlementEnd)}</dd>
        <dt>V1 refund rule</dt><dd>{tree.failureRuleConfigured ? "RefundBuyers (0), recorded onchain" : unset("RefundBuyers (0) requires explicit owner approval")}</dd>
        <dt>Judging policy</dt><dd className="mono">{tree.judgingPolicySha256 === ZERO32 ? unset("Not set (zero digest)") : tree.judgingPolicySha256}</dd>
        <dt>Policy URI</dt><dd>{tree.judgingPolicyURI || unset("Not set")}</dd>
        <dt>Slot data</dt><dd>{tree.slotDataVersion === 0 ? unset("Not set (version 0)") : `v${tree.slotDataVersion}, ${short(tree.slotDataSha256)}`}{slots && <> · this site: v{slots.file.version}, {short("0x" + slots.sha256)} · {slotVerified ? "matches" : "no match"}</>}</dd>
        <dt>Outcome</dt><dd>{outcome}</dd>
        <dt>Owner</dt><dd><a className="mono" href={`${rt.explorer}/address/${tree.owner}`} target="_blank" rel="noreferrer">{short(tree.owner)}</a></dd>
        <dt>Pending owner</dt><dd className="mono">{tree.pendingOwner === ZERO ? unset("None") : short(tree.pendingOwner)}</dd>
        <dt>Fee beneficiary</dt><dd className="mono">{short(tree.feeBeneficiary)}</dd>
      </dl>

      <h3>Funds held, same block</h3>
      <dl className="facts">
        <dt>Gift pool (treasury)</dt><dd className="num" data-testid="treasury">{formatEth(tree.treasury, 18)}</dd>
        <dt>Total claimable</dt><dd className="num" data-testid="total-claimable">{formatEth(tree.totalClaimable, 18)}</dd>
        <dt>Reserved (sum)</dt><dd className="num" data-testid="reserved">{formatEth(reserved, 18)}</dd>
        <dt>Contract balance</dt><dd className="num">{formatEth(tree.balance, 18)}{tree.balance === reserved ? " (equals reserved)" : tree.balance > reserved ? " (surplus is not claimable)" : " (below reserved)"}</dd>
      </dl>

      <h3>How it works</h3>
      <ul className="hint list">
        <li>Slots 0 to 9999. Prices: bauble 0.001, snowflake 0.002, bell 0.003, gift 0.005, Pepe 0.008, light string 0.012, star 0.020 ETH. Gas is extra.</li>
        <li>Each payment: 60% gifts, 25% to an eligible referrer (one who already owns an ornament and is not the buyer), 10% founder, 5% operations. With no eligible referrer, 85% goes to gifts.</li>
        <li>One judged wish per address. A free wish and a wish sent with a purchase are equally eligible; purchases and referrals play no part in judging.</li>
        <li>After the deadline the judge settles ten distinct wish IDs; the contract applies the frozen shares to the gift pool, and any credit can be claimed. A share can be zero.</li>
        <li>With RefundBuyers approved and V1 launched, gift refunds open at the deadline if fewer than ten wishes were recorded, upon a judge's shortfall declaration, or at the settlement end if the round remains unsettled. Settlement closes refunds permanently.</li>
        <li>RefundBuyers is V1’s sole supported rule. V1 validates and freezes terms in the same call that opens entries. A separate freeze or another rule requires a reviewed replacement.</li>
        <li>The owner cannot withdraw participants' funds. There are no guaranteed returns.</li>
      </ul>
    </section>
  );
}

function SetupPanel({ tree, ready, busy, run, isOwner, isPending, isJudge }: { tree: TreeState; ready: boolean; busy: boolean; run: (r: TxRequest) => Promise<void>; isOwner: boolean; isPending: boolean; isJudge: boolean }) {
  const [next, setNext] = useState("");
  const [ids, setIds] = useState("");
  const off = !ready || busy;
  const rawIds = ids.trim().split(/[ ,]+/);
  const idList = rawIds.every((id) => /^\d+$/.test(id)) ? rawIds.map(BigInt) : [];
  const validIds = idList.length === 10 && new Set(idList).size === 10 && idList.every((id) => id < tree.wishCount);
  const judging = tree.launched && tree.blockTime >= tree.deadline && tree.outcome === 0;
  return (
    <section aria-labelledby="roles-h">
      <h2 className="sr-only" id="roles-h">Contract roles</h2>
      {isPending && <><h3>Ownership offer</h3><button className="btn btn-primary wide" disabled={off} onClick={() => run({ label: "Accept ownership", functionName: "acceptOwnership" })}>Accept ownership</button></>}
      {isOwner && <>
        <h3>Owner</h3>
        <p>Term setup and launch are disabled in this release. See Rules for the confirmed V1 terms.</p>
        <label>Offer ownership to<input value={next} onChange={(e) => setNext(e.target.value.trim())} placeholder="0x…" spellCheck={false} /></label>
        <button className="btn" disabled={off || !validAddress(next)} onClick={() => run({ label: "Offer ownership", functionName: "transferOwnership", args: [next] })}>Offer ownership</button>
      </>}
      {isJudge && <>
        <h3>Judge</h3>
        <p>Available from the deadline. Review the exported wishes against the frozen policy first.</p>
        <label>Ten winning wish IDs in payout order<input value={ids} onChange={(e) => setIds(e.target.value)} placeholder="12 4 88 …" /></label>
        <button className="btn btn-primary wide" disabled={off || !judging || tree.refundsAvailable || !validIds} onClick={() => run({ label: "Settle", functionName: "settle", args: [idList] })}>Settle ten winners</button>
        <button className="btn wide" disabled={off || !judging} onClick={() => run({ label: "Declare shortfall", functionName: "declareShortfall" })}>Declare shortfall and open refunds</button>
        {!judging && <p className="note">Judging actions require a launched round past its deadline with a pending outcome.</p>}
      </>}
    </section>
  );
}

function ExportPanel({ rt, client, tree }: { rt: Runtime; client: PublicClient; tree: TreeState | null }) {
  const [state, setState] = useState<string>("");
  const [digest, setDigest] = useState("");
  if (FIXTURE) return <section aria-labelledby="export-h"><h2 className="sr-only" id="export-h">Export wishes for judging</h2>
    <p className="note" data-testid="export-fixture">Wish export is unavailable in the synthetic fixture. Open the site without <span className="mono">?fixture</span> to export the confirmed onchain wishes.</p></section>;
  const make = async () => {
    if (!tree) return;
    setState("Reading every wish at the confirmed block…");
    try {
      // the count and every page are read at this exact hash; a replaced block aborts the download
      const snap = { number: tree.blockNumber, hash: tree.blockHash };
      setDigest("");
      const w = await readWishes(client, rt, snap);
      const wishes = w.wishes;
      const body = { chainId: rt.chain.id, contract: rt.address, blockNumber: w.blockNumber.toString(), blockHash: w.blockHash,
        deadline: w.deadline.toString(), afterDeadline: w.deadline > 0n && w.blockTime >= w.deadline,
        judgingPolicySha256: w.judgingPolicySha256, judgingPolicyURI: w.judgingPolicyURI,
        wishes: wishes.map((x) => ({ id: x.id, text: x.wish })) };
      const wishesDigest = await sha256Hex(new TextEncoder().encode(JSON.stringify(body.wishes)));
      const bytes = new TextEncoder().encode(JSON.stringify({ ...body, wishesSha256: wishesDigest }, null, 2));
      const d = await sha256Hex(bytes);
      setDigest(d);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bytes], { type: "application/json" }));
      a.download = `imd-tree-wishes-${tree.blockNumber}.json`;
      a.click();
      setState(`Exported ${wishes.length} wishes at block ${tree.blockNumber}.`);
    } catch (e) { setState(e instanceof BlockChangedError ? e.message : explainError(e)); }
  };
  return (
    <section aria-labelledby="export-h">
      <h2 className="sr-only" id="export-h">Export wishes for judging</h2>
      <p>Downloads every judged wish ID and text, free and paid, at the confirmed block, with chain, contract, block hash and policy digest. No purchase or referral data is included. Submit it by hand at <a href="https://explorer.imd.fun/launch" target="_blank" rel="noreferrer">explorer.imd.fun/launch</a> with the frozen rubric.</p>
      {tree && !(tree.deadline > 0n && tree.blockTime >= tree.deadline) && <p className="note">The deadline has not passed, so this would be a preview, not the judging snapshot.</p>}
      <button className="btn btn-primary wide" disabled={!tree} onClick={make}>Download wish export</button>
      <p className="note" role="status">{state}{digest && <> File SHA-256 <span className="mono">{digest}</span></>}</p>
    </section>
  );
}
