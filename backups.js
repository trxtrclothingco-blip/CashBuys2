import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, writeBatch } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const auth = getAuth(getApp()), db = getFirestore(getApp());
const app = document.getElementById("app");

const panel = document.createElement("details");
panel.className = "panel";
panel.hidden = true;
panel.innerHTML = `<summary>Backups</summary><p><button id="backupNow">Back up now</button></p><div></div>`;
app.append(panel);

// Layout: daily work on the left, reports and admin on the right
const work = document.createElement("div"), admin = document.createElement("div"), layout = document.createElement("div");
layout.className = "layout";
layout.append(work, admin);
const totals = document.getElementById("totals");
const banner = totals.nextElementSibling;
const find = text => [...app.querySelectorAll(":scope > details")].find(d => d.querySelector("summary").textContent.startsWith(text));
const tabs = document.getElementById("tabs");
work.append(...[document.getElementById("search"), tabs, document.getElementById("buybacks"), find("Add buyback"), find("Add stock")].filter(Boolean));
tabs.addEventListener("click", () => document.getElementById("buybacks").open = true);
admin.append(...app.querySelectorAll(":scope > details"));
totals.after(banner, layout);
if (matchMedia("(min-width: 900px)").matches) document.getElementById("buybacks").open = true;

let saved = [], busy = false;
const load = async () => (await getDocs(collection(db, "backups"))).docs.map(d => ({ ref: d.ref, ...d.data() }));

function list() {
  const days = [...new Set(saved.map(b => b.date))].sort().reverse();
  panel.querySelector("div").innerHTML = days.map(d =>
    `<p>${d.split("-").reverse().join("/")} <button data-day="${d}">Download</button></p>`).join("") || "<p>No backups yet.</p>";
}

async function backup(force) {
  if (busy) return;
  busy = true;
  try {
    saved = await load();
    const now = Date.now();
    if (force || !saved.some(b => now - b.at < 864e5)) {
      const rows = (await getDocs(collection(db, "buybacks"))).docs.map(d => ({ id: d.id, ...d.data() }));
      const date = new Date().toLocaleDateString("en-CA"), batch = writeBatch(db);
      // Keep 30 days, and replace today's copy if there is one
      const keep = [...new Set([date, ...saved.map(b => b.date)])].sort().reverse().slice(0, 30);
      saved.filter(b => b.date === date || !keep.includes(b.date)).forEach(b => batch.delete(b.ref));
      // Split so each document stays under Firestore's size limit
      for (let i = 0; i * 200 < rows.length; i++)
        batch.set(doc(db, "backups", `${date}_${now}_${i}`), { date, at: now, part: i, json: JSON.stringify(rows.slice(i * 200, i * 200 + 200)) });
      await batch.commit();
      saved = await load();
    }
    list();
  } catch (err) {
    panel.querySelector("div").textContent = "Backup failed: " + (err.code || err.message);
  }
  busy = false;
}

function download(day) {
  const rows = saved.filter(b => b.date === day).sort((a, b) => a.part - b.part).flatMap(b => JSON.parse(b.json));
  const cell = v => { v = String(v ?? ""); if (/^[=+\-@0]/.test(v)) v = "\t" + v; return `"${v.replace(/"/g, '""')}"`; };
  const table = [["Ticket", "Name", "Phone", "Email", "Address", "Item", "Loan", "Interest", "Taken", "Due", "Status", "Payments"],
    ...rows.map(r => [r.no ? "CB#" + r.no : r.id.slice(0, 6), r.name, r.phone, r.email, r.address, r.item, r.loan / 100, r.interest / 100, r.start, r.due, r.status,
      r.payments.map(p => `${p.date} ${p.type} ${p.amount / 100} ${p.by || ""}`).join("; ")])];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + table.map(r => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
  a.download = `cash-buys-${day}.csv`;
  a.click();
}

panel.onclick = e => {
  if (e.target.id === "backupNow") backup(true);
  if (e.target.dataset.day) download(e.target.dataset.day);
};

let timer;
onAuthStateChanged(auth, async user => {
  clearInterval(timer);
  panel.hidden = true;
  saved = [];
  list();
  if (!user) return;
  const me = await getDoc(doc(db, "staff", user.uid)).catch(() => null);
  if (auth.currentUser !== user || me?.data()?.role !== "owner") return;
  panel.hidden = false;
  backup(false);
  timer = setInterval(() => backup(false), 36e5);
});

// Keep the same sections open and the same place on screen after a refresh
const sections = [...app.querySelectorAll("details.panel")];
const name = d => d.querySelector("summary").textContent;
const opened = JSON.parse(sessionStorage.getItem("open") || "null");
if (opened) sections.forEach(d => d.open = opened.includes(name(d)));
sections.forEach(d => d.addEventListener("toggle", () =>
  sessionStorage.setItem("open", JSON.stringify(sections.filter(x => x.open).map(name)))));
const place = Number(sessionStorage.getItem("scroll") || 0);
addEventListener("pagehide", () => sessionStorage.setItem("scroll", scrollY));
if (place) setTimeout(() => scrollTo(0, place), 1500);

// Computer screens only: phones keep the layout they have
document.head.insertAdjacentHTML("beforeend", `<style>@media(min-width:900px){
body{max-width:100rem;padding:1rem 2rem}
.layout{grid-template-columns:minmax(0,1fr) 20rem;gap:1.5rem}
.layout>div:first-child{display:grid;grid-template-columns:1fr 1fr;gap:0 .8rem;align-items:start}
.layout>div:first-child>#search,.layout>div:first-child>#tabs,.layout>div:first-child>#buybacks,.layout>div:first-child>details[open]{grid-column:1/-1}
.layout>div:first-child>#search{order:-3}.layout>div:first-child>#tabs{order:-2;margin-top:0}
.layout>div:first-child>details:not(#buybacks){order:-1}
.layout>div:last-child{position:sticky;top:1rem;max-height:calc(100vh - 2rem);overflow-y:auto}
.layout>div:last-child .panel{padding:.6rem .8rem;margin-bottom:.5rem}
#add,#addStock{display:grid;grid-template-columns:1fr 1fr;gap:0 1rem;align-items:end}
#add>div,#add>fieldset,#add>p,#add>button,#addStock>button{grid-column:1/-1}}</style>`);
