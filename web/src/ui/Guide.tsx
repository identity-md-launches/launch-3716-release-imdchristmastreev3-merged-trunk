// "How it works": the public guide and whitepaper, at #guide. Static text only: it renders without a
// wallet, an RPC or even the deployment manifest. Terms the owner has not set are marked pending;
// live values are on the tree page under Rules.
import { KINDS, MODEL_CREDIT, NOTICES_URL } from "../config";
import { OrnamentIcon } from "./OrnamentIcon";

const SAMPLE = ["#c8102e", "#9fd3ff", "#e9b949", "#1f8a5f", "#4f9b3a", "#ffb347", "#f2c14e"];
const Pending = ({ children }: { children: React.ReactNode }) => <span className="pending">Pending: {children}</span>;

export function Guide({ onBack }: { onBack: () => void }) {
  return (
    <div className="guide">
      <header className="guide-top">
        <a className="brand" href="#" onClick={(e) => { e.preventDefault(); onBack(); }}>
          <img src="./favicon.svg" width={28} height={28} alt="" />
          <span className="brand-name">IMD Christmas Tree</span>
        </a>
        <button className="btn btn-primary" onClick={onBack}>Back to the tree</button>
      </header>
      <main className="guide-body" id="guide-main">
        <h1>How the tree works</h1>
        <p className="lede">A shared 3D fir with 10,000 ornament slots on Sepolia. Hang an ornament with a wish, or enter a wish for free. Ten wishes are chosen by a judge and share the gift pool.</p>
        <p className="callout">Sales and wish entries are closed in this release. Everything below describes the deployed V1 contract; the owner must set and approve the terms and call <code>launch()</code> before anything opens. This runs on the Sepolia test network with test ETH, which has no real-world value.</p>

        <nav aria-label="On this page" className="toc">
          <a href="#g-purpose">Purpose</a><a href="#g-prices">Prices</a><a href="#g-wishes">Wishes</a><a href="#g-selection">Selection</a>
          <a href="#g-money">Where payments go</a><a href="#g-referrals">Referrals</a><a href="#g-refunds">Refunds</a><a href="#g-terms">Open terms</a>
        </nav>

        <h2 id="g-purpose">Purpose</h2>
        <p>The tree is a public, shared decoration. Each ornament is a permanent onchain record: who hung it, which slot, its type, colour and wish. The gift pool collects most of every payment and is paid to the authors of ten selected wishes.</p>

        <h2 id="g-prices">Ornaments and prices</h2>
        <p>Seven types, each with a fixed price in ETH. Network gas is paid on top of the price.</p>
        <ul className="guide-kinds">
          {KINDS.map((k, i) => <li key={k.kind}><OrnamentIcon kind={k.kind} color={SAMPLE[i]} size={40} /><span>{k.name}</span><span className="num">{k.eth} ETH</span></li>)}
        </ul>
        <p>Every slot from 0 to 9999 holds one ornament. A bought slot cannot be bought again.</p>

        <h2 id="g-wishes">Wishes are public and permanent</h2>
        <ul>
          <li>Wishes are stored onchain in plain text, up to 280 bytes. Anyone can read them and they cannot be edited or deleted. Do not write private information.</li>
          <li>Each address has one judged wish. It can come with a purchase or be entered for free (gas only).</li>
          <li>Free and paid wishes are equally eligible. Buying more ornaments, a pricier type or referring others does not improve a wish’s chance.</li>
        </ul>

        <h2 id="g-selection">How the ten wishes are selected</h2>
        <ol>
          <li><strong>Entries close</strong> at the deadline the owner sets before launch.</li>
          <li><strong>Export.</strong> Anyone can download every judged wish, with its ID, at a confirmed block from the Export tool on the tree page. The file holds no purchase or referral data.</li>
          <li><strong>Judge.</strong> The judge address reviews the export against the published judging policy (its SHA-256 is stored onchain) and settles exactly ten distinct wish IDs in payout order. This is a judged selection, not a random draw.</li>
          <li><strong>Claim.</strong> The contract applies the published payout shares to the gift pool. If you receive a credit, you can claim it to your wallet. A share can be zero, and the pool can be empty, so selection does not guarantee a payment.</li>
        </ol>

        <h2 id="g-money">Where each payment goes</h2>
        <div className="split" role="img" aria-label="Split of each payment: 60% gifts, 25% referrer, 10% founder, 5% operations">
          <span style={{ flexBasis: "60%" }} className="s-gift">60% gifts</span>
          <span style={{ flexBasis: "25%" }} className="s-ref">25%</span>
          <span style={{ flexBasis: "10%" }} className="s-founder">10%</span>
          <span style={{ flexBasis: "5%" }} className="s-ops" />
        </div>
        <table className="guide-table">
          <thead><tr><th scope="col">Share</th><th scope="col">With an eligible referrer</th><th scope="col">Without one</th></tr></thead>
          <tbody>
            <tr><th scope="row">Gift pool</th><td className="num">60%</td><td className="num">85%</td></tr>
            <tr><th scope="row">Direct referrer</th><td className="num">25%</td><td className="num">0%</td></tr>
            <tr><th scope="row">Founder</th><td className="num">10%</td><td className="num">10%</td></tr>
            <tr><th scope="row">Operations</th><td className="num">5%</td><td className="num">5%</td></tr>
          </tbody>
        </table>
        <p>Founder and operations shares go to the contract’s fixed fee beneficiary. The owner cannot withdraw the gift pool or anyone’s credit.</p>

        <h2 id="g-referrals">Referrals</h2>
        <ul>
          <li>Share a link ending in <code>?ref=</code> and your wallet address. A buyer who opens it can keep or remove the referrer before signing.</li>
          <li>A referrer is eligible only if they already own an ornament when the purchase is made. Referring yourself is invalid.</li>
          <li>An eligible referrer is credited 25% of that purchase directly. If the referrer is not eligible, that 25% goes to the gift pool instead.</li>
          <li>Referral credit is not a return on anything and nothing is guaranteed: it depends only on purchases made through your link.</li>
        </ul>

        <h2 id="g-refunds">Refunds</h2>
        <p>Only gift contributions can be refunded: the 60% (or 85%) of each purchase that went to the gift pool. Referral credit and the founder and operations shares are never refunded. Under the V1 rule (RefundBuyers), once launched, gift refunds open:</p>
        <ul>
          <li>at the deadline, if fewer than ten wishes were entered;</li>
          <li>when the judge declares a shortfall; or</li>
          <li>at the settlement end, if the round is still unsettled.</li>
        </ul>
        <p>A refund is credited to your balance; you then claim it. Settlement closes refunds for good.</p>

        <h2 id="g-terms">Terms not yet set</h2>
        <p>These are chosen by the owner and frozen at launch. Until then they are not terms of anything.</p>
        <dl className="facts guide-facts">
          <dt>Entry deadline</dt><dd><Pending>not set</Pending></dd>
          <dt>Judge</dt><dd><Pending>not set</Pending></dd>
          <dt>Ten winner shares</dt><dd><Pending>not set</Pending></dd>
          <dt>Settlement window</dt><dd><Pending>not set</Pending></dd>
          <dt>Judging policy</dt><dd><Pending>not published</Pending></dd>
          <dt>Refund rule</dt><dd><Pending>RefundBuyers needs owner approval</Pending></dd>
        </dl>
        <p>The tree page’s Rules tab shows the live values read from the contract.</p>

        <h2>No guarantees</h2>
        <p>This is an experiment on a test network. There are no guaranteed earnings, winnings or returns, and nothing here is financial advice.</p>

        <footer className="guide-foot">
          <p>Tree model: <a href={MODEL_CREDIT.url} target="_blank" rel="noreferrer">{MODEL_CREDIT.title} by {MODEL_CREDIT.author}</a>, <a href={MODEL_CREDIT.licenseUrl} target="_blank" rel="noreferrer">{MODEL_CREDIT.license}</a>. <a href={NOTICES_URL}>Asset and software notices</a>.</p>
        </footer>
      </main>
    </div>
  );
}
