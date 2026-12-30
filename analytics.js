import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const auth = getAuth(getApp()), db = getFirestore(getApp());
const money = p => "£" + (p / 100).toLocaleString("en-GB", { minimumFractionDigits: 2 });
const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
let stop, stopIds, rows = [], ids = [], year = "", view = sessionStorage.getItem("view") || "Overview", metric = "earned";
const METRICS = { earned: ["Earned", true], lent: ["Money lent", true], interest: ["Interest received", true], sales: ["Sales", true],
  loans: ["New loans", false], extended: ["Extensions", false], redeemed: ["Redeemed", false], sold: ["Items sold", false] };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uk = d => d.split("-").reverse().join("/");

const panel = document.createElement("details");
panel.className = "panel";
panel.hidden = true;
panel.innerHTML = `<summary>Analytics</summary><div></div>`;
document.getElementById("search").before(panel);

function draw() {
  const now = new Date().toLocaleDateString("en-CA");
  const month = now.slice(0, 7);
  const open = rows.filter(r => r.status === "open");
  const due = open.filter(r => r.due.startsWith(month));
  const late = open.filter(r => r.due < now);
  const pays = rows.flatMap(r => r.payments.map(p => ({ ...p, loan: r.loan })));
  const [y, m] = month.split("-").map(Number);
  const months = year
    ? Array.from({ length: 12 }, (_, i) => `${year}-${String(12 - i).padStart(2, "0")}`).filter(k => k <= month)
    : Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
  const years = [...new Set([month, ...rows.map(r => r.start), ...pays.map(p => p.date)].map(d => d.slice(0, 4)))].sort().reverse();

  const data = months.map(k => {
    const made = rows.filter(r => !r.manual && r.start.startsWith(k));
    const p = pays.filter(x => x.date.startsWith(k));
    const redeemed = p.filter(x => x.type === "redeem"), sold = p.filter(x => x.type === "sell");
    return {
      k, loans: made.length, lent: sum(made, r => r.loan),
      interest: sum(p.filter(x => x.type === "extend"), x => x.amount) + sum(redeemed, x => x.amount - x.loan),
      extended: p.filter(x => x.type === "extend").length, redeemed: redeemed.length, sold: sold.length,
      sales: sum(sold, x => x.amount), profit: sum(sold, x => x.amount - x.loan)
    };
  });
  const top = Math.max(1, ...data.map(d => d.interest + d.profit));
  const name = k => new Date(k + "-01").toLocaleDateString("en-GB", { month: "long", year: "numeric" });

  const repay = a => money(sum(a, r => r.loan + r.interest));
  const fees = sum(pays.filter(x => x.type === "extend"), x => x.amount);
  const byMonth = [...new Set(open.map(r => r.due.slice(0, 7)))].sort()
    .map(k => `${name(k)}: <b>${repay(open.filter(r => r.due.startsWith(k)))}</b>`).join("<br>");

  const what = { extend: "Extended", redeem: "Redeemed", sell: "Sold", stock: "Sent to stock", removed: "Removed from stock list" };
  const activity = rows.flatMap(r => r.payments.map(p => ({ ...p, r })))
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 100)
    .map(a => `<p><b>${what[a.type]}</b> by ${esc(a.by || "not recorded")}, ${uk(a.date)}<br>
      ${esc(a.r.name)}, ${esc(a.r.item)} (${a.r.no ? "CB#" + a.r.no : a.r.id.slice(0, 6)}), ${money(a.amount)}</p>`).join("");
  const idList = ids.map(i => {
    const r = rows.find(x => x.phone.replace(/\D/g, "") === i.id);
    return `<p><b>${esc(r?.name || "Unknown")}</b>, ${esc(r?.phone || i.id)}<br><b style="color:var(--brand)">&#10004; ID verified</b><br>
      ${esc(i.type)} ending ${esc(i.last4)}, checked by ${esc(i.by)} ${i.at ? i.at.toDate().toLocaleDateString("en-GB") : ""}</p>`;
  }).join("");

  const tile = (label, value, note = "") => `<div class="tile"><small>${label}</small><b>${value}</b><small>${note}</small></div>`;
  const line = (label, value) => `<div class="row"><span>${label}</span><b>${value}</b></div>`;
  const value = d => metric === "earned" ? d.interest + d.profit : d[metric];
  const show = v => METRICS[metric][1] ? money(v) : String(v);
  const views = {
    Overview: `<div class="tiles">
        ${tile("Total due", repay(open), open.length + " open loans")}
        ${tile("Due this month", repay(due), due.length + " loans")}
        ${tile("Overdue", repay(late), late.length + " loans")}
        ${tile("Extension fees", money(fees), "collected")}</div>
      <section><h3>What is owed</h3>${line("Money lent", money(sum(open, r => r.loan)))}${line("Interest", money(sum(open, r => r.interest)))}</section>
      <section><h3>Due by month</h3>${[...new Set(open.map(r => r.due.slice(0, 7)))].sort()
        .map(k => line(name(k), repay(open.filter(r => r.due.startsWith(k))))).join("") || "<p>Nothing due.</p>"}</section>`,
    Monthly: `<label>Show <select id="year"><option value="">Last 12 months</option>
        ${years.map(v => `<option ${v === year ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <div class="tiles">${tile("Earned", money(sum(data, d => d.interest + d.profit)))}${tile("Lent", money(sum(data, d => d.lent)))}</div>
      ${data.map((d, i) => `<details class="month" ${i ? "" : "open"}><summary>${name(d.k)}: ${money(d.interest + d.profit)}</summary>
        <div class="bar" style="width:${Math.max(0, (d.interest + d.profit) / top * 100)}%"></div>
        ${line("New loans", d.loans)}${line("Money lent", money(d.lent))}${line("Interest received", money(d.interest))}
        ${line("Extended", d.extended)}${line("Redeemed", d.redeemed)}${line("Sold", d.sold)}
        ${line("Sales", money(d.sales))}${line("Sales over loan amount", money(d.profit))}</details>`).join("")}`,
    Graph: `<label>Figure <select id="metric">${Object.entries(METRICS).map(([k, m]) => `<option value="${k}" ${k === metric ? "selected" : ""}>${m[0]}</option>`).join("")}</select></label>
      <label>Period <select id="year"><option value="">Last 12 months</option>${years.map(v => `<option ${v === year ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <canvas width="720" height="420" style="width:100%;border-radius:12px"></canvas>
      <p><button id="exportGraph">Export graph</button></p>
      <section><h3>Timeline</h3>${[...data].reverse().map(d => line(name(d.k), show(value(d)))).join("")}</section>`,
    Activity: activity || "<p>Nothing yet.</p>",
    "ID records": idList || "<p>None yet.</p>"
  };
  panel.querySelector("div").innerHTML = `<div class="atabs">${Object.keys(views)
    .map(v => `<button data-view="${v}" class="${v === view ? "on" : ""}">${v}</button>`).join("")}</div>
    <div class="view">${views[view]}</div>`;
  if (view === "Graph") chart([...data].reverse(), value, show);
}

document.head.insertAdjacentHTML("beforeend", `<style>
.atabs{display:grid;grid-template-columns:1fr 1fr;gap:.4rem;margin:.8rem 0}
.tiles{display:grid;grid-template-columns:1fr 1fr;gap:.5rem;margin-bottom:.8rem}
.tile,.view section,.view .month,.view>p{border:1px solid var(--line);border-radius:12px;background:var(--bg);padding:.7rem;margin:0 0 .6rem}
.tile{margin:0;min-width:0}.tile small{display:block}.tile b{display:block;font-size:1.25rem;color:var(--brand);overflow-wrap:anywhere}
.row{display:flex;justify-content:space-between;gap:.6rem;padding:.4rem 0;border-top:1px solid var(--line)}
.bar{height:8px;background:var(--brand);border-radius:4px;margin:.5rem 0}
</style>`);
// Bar chart, oldest month on the left
function chart(data, value, show) {
  const c = panel.querySelector("canvas"), g = c.getContext("2d");
  const top = Math.max(1, ...data.map(value)), low = Math.min(0, ...data.map(value));
  const zero = 70 + 280 * top / (top - low), step = 690 / data.length;
  g.fillStyle = "#fff"; g.fillRect(0, 0, 720, 420);
  g.fillStyle = "#111"; g.textAlign = "left"; g.font = "bold 20px sans-serif";
  g.fillText(`Cash Buys: ${METRICS[metric][0]}, ${year || "last 12 months"}`, 16, 30);
  g.fillRect(16, zero, 690, 1);
  g.textAlign = "center";
  data.forEach((d, i) => {
    const x = 16 + i * step, v = value(d), h = 280 * Math.abs(v) / (top - low);
    g.fillStyle = v < 0 ? "#b3261e" : "#0f5c4a";
    g.fillRect(x + step * .15, v < 0 ? zero : zero - h, step * .7, h);
    g.fillStyle = "#111"; g.font = "12px sans-serif";
    if (v) g.fillText(show(v), x + step / 2, v < 0 ? zero + h + 14 : zero - h - 6, step);
    g.fillText(new Date(d.k + "-01").toLocaleDateString("en-GB", { month: "short" }), x + step / 2, 390);
    g.fillText(d.k.slice(0, 4), x + step / 2, 406);
  });
}

panel.addEventListener("click", e => {
  if (e.target.id === "exportGraph") panel.querySelector("canvas").toBlob(blob => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `cash-buys-${metric}-${year || "last-12-months"}.png`;
    a.click();
  });
  if (e.target.dataset.view) { view = e.target.dataset.view; sessionStorage.setItem("view", view); draw(); }
});

panel.addEventListener("change", e => {
  if (e.target.id === "year") { year = e.target.value; draw(); }
  if (e.target.id === "metric") { metric = e.target.value; draw(); }
});

onAuthStateChanged(auth, async user => {
  stop?.();
  stopIds?.();
  rows = [];
  ids = [];
  panel.hidden = true;
  panel.querySelector("div").innerHTML = "";
  if (!user) return;
  const me = await getDoc(doc(db, "staff", user.uid)).catch(() => null);
  if (auth.currentUser !== user || me?.data()?.role !== "owner") return;
  panel.hidden = false;
  if ([...document.querySelectorAll("#app > button")].some(b => b.textContent.startsWith("Download backup")) && Date.now() - Number(localStorage.getItem("lastBackup") || 0) > 864e5) {
    const due = document.createElement("button");
    due.className = "main";
    due.textContent = "Daily backup due: tap to download";
    due.onclick = () => {
      [...document.querySelectorAll("#app > button")].find(b => b.textContent.startsWith("Download backup"))?.click();
      localStorage.setItem("lastBackup", Date.now());
      due.remove();
    };
    document.getElementById("totals").after(due);
  }
  stop = onSnapshot(collection(db, "buybacks"), s => { rows = s.docs.map(d => ({ id: d.id, ...d.data() })); draw(); });
  stopIds = onSnapshot(collection(db, "customerids"), s => { ids = s.docs.map(d => ({ id: d.id, ...d.data() })); draw(); });
});
