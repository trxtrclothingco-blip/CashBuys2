import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, writeBatch } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const auth = getAuth(getApp()), db = getFirestore(getApp());
const app = document.getElementById("app");

const panel = document.createElement("details");
panel.className = "panel";
panel.hidden = true;
panel.innerHTML = `<summary>Backups</summary><p><button id="backupNow">Back up now</button></p><label><input type="checkbox" id="autoHere" style="width:auto;min-height:0"> Download the daily backup to this computer</label><div></div>`;
app.append(panel);

// Layout: most used first, grouped under plain headings
const totals = document.getElementById("totals"), banner = totals.nextElementSibling;
const layout = document.createElement("div"), work = document.createElement("div"), side = document.createElement("div");
layout.className = "layout";
layout.append(work, side);
const all = [...app.querySelectorAll(":scope > details")];
const take = (title, help) => {
  const d = all.find(x => x.querySelector("summary").textContent.startsWith(title));
  if (d && help) d.querySelector("summary").dataset.help = help;
  return d;
};
const group = (title, items) => {
  const g = document.createElement("section");
  g.innerHTML = `<h2>${title}</h2>`;
  g.append(...items.filter(Boolean));
  return g;
};
const tabs = document.getElementById("tabs"), records = take("Buybacks", "Tap a tab above, then act on a record");
const addBuyback = take("Add buyback", "A customer is leaving an item");
addBuyback?.classList.add("primary");
work.append(...[addBuyback, document.getElementById("search"), tabs, records || document.getElementById("list"), take("Add stock", "Items you own that are for sale"), take("Sales contract", "Buying outright, no buy back")].filter(Boolean));
side.append(
  group("Today", [take("Daily call list", "Who to ring or message"), take("Today's", "Money out and in"), take("Cash up", "Check the till")]),
  group("Tools", [take("Offer calculator", "What to lend"), take("Loan agreements", "Find and reprint")]),
  group("Owner", [take("Analytics", "Earnings and graphs"), take("Staff", "Logins and details"), take("Excel", "Import old sheets"), take("Backups", "Daily copies")]));
side.children[1].append(...app.querySelectorAll(":scope > details")); // anything else
totals.after(banner, layout);
tabs.addEventListener("click", () => { if (records) records.open = true; });
if (matchMedia("(min-width: 900px)").matches && records) records.open = true;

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

// Off unless switched on in this browser
const autoHere = panel.querySelector("#autoHere");
autoHere.checked = localStorage.getItem("autoHere") === "yes";
autoHere.onchange = () => localStorage.setItem("autoHere", autoHere.checked ? "yes" : "no");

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
  // On a computer, also save today's copy to Downloads once a day
  const daily = async () => {
    await backup(false);
    const today = new Date().toLocaleDateString("en-CA");
    if (localStorage.getItem("autoHere") !== "yes" || !matchMedia("(pointer: fine)").matches || localStorage.getItem("downloaded") === today) return;
    const latest = saved.map(b => b.date).sort().at(-1);
    if (!latest) return;
    download(latest);
    localStorage.setItem("downloaded", today);
  };
  daily();
  timer = setInterval(daily, 36e5);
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


// Phones only: records start folded, showing customer, item and due date
document.head.insertAdjacentHTML("beforeend", `<style>.more{display:none}
@media(max-width:899px){.more{display:block;width:100%}
li.fold:not(.open)>:not(p:nth-of-type(1)):not(p:nth-of-type(2)):not(:has(.status)):not(.more){display:none!important}}</style>`);
const cards = document.getElementById("list"), unfolded = new Set();
function fold() {
  for (const li of cards.children) {
    const paras = li.querySelectorAll(":scope > p");
    if (li.querySelector(".more") || li.querySelector("[data-new]") || paras.length < 2) continue;
    const key = li.dataset.id || paras[0].textContent + paras[1].textContent;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "more";
    const set = open => {
      li.classList.toggle("open", open);
      button.textContent = open ? "Hide details ▴" : "Show details ▾";
    };
    button.onclick = () => {
      const open = !unfolded.has(key);
      open ? unfolded.add(key) : unfolded.delete(key);
      set(open);
    };
    li.classList.add("fold");
    set(unfolded.has(key));
    (li.querySelector(".status")?.closest("p") || paras[1]).after(button);
  }
}
new MutationObserver(fold).observe(cards, { childList: true });
fold();
