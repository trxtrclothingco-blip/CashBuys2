import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, onSnapshot, runTransaction, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const fb = initializeApp(firebaseConfig), auth = getAuth(fb), db = getFirestore(fb);
const $ = id => document.getElementById(id);
const TERM = 28, SOON = 7;
document.head.insertAdjacentHTML("beforeend", `<style>li.redeemed{border-left-color:#6ea8fe!important;background:#13233b!important}.redeemed .status{color:#6ea8fe;font-weight:700;text-transform:uppercase}</style>`);
// Tabs on a customer's profile
const CUST_TABS = {
  Open: r => r.status === "open",
  Redeemed: r => r.status === "redeemed",
  "Not redeemed": r => r.status === "stock" || r.status === "sold"
};
let ctab = sessionStorage.getItem("ctab") || "Open";
const stamp = r => r.created?.toDate ? `<p><small>Added ${r.created.toDate().toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</small></p>` : "";
const where = r => r.location ? `<p class="where">📍 ${esc(r.location)}</p>` : "";
const ref = r => r.no ? "CB#" + r.no : r.id.slice(0, 6);
// Save a record with the next ticket number
const create = data => {
  const item = doc(collection(db, "buybacks")), counter = doc(db, "counters", "tickets");
  return runTransaction(db, async t => {
    const no = ((await t.get(counter)).data()?.last || 0) + 1;
    t.set(counter, { last: no });
    t.set(item, { ...data, no });
    return { ...data, no, id: item.id };
  });
};
const money = p => "£" + (p / 100).toFixed(2);
const today = () => new Date().toLocaleDateString("en-CA");
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const daysLeft = d => Math.round((Date.parse(d) - Date.parse(today())) / 864e5);
const nice = d => d.split("-").reverse().join("/");
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
let rows = [], tab = sessionStorage.getItem("tab") || "Open", cust = null, stop;
const key = r => r.phone.replace(/\D/g, "");

$("login").onsubmit = e => {
  e.preventDefault();
  const f = e.target;
  signInWithEmailAndPassword(auth, f.email.value, f.password.value)
    .catch(() => alert("Sign-in failed. Check the email and password."));
};
$("out").onclick = () => signOut(auth);

onAuthStateChanged(auth, user => {
  $("login").hidden = !!user;
  $("app").hidden = $("out").hidden = !user;
  stop?.();
  rows = [];
  cust = user ? sessionStorage.getItem("cust") : null; // stay where you were after a refresh
  if (!user && !$("login").hidden) sessionStorage.removeItem("cust");
  render();
  if (user) stop = onSnapshot(collection(db, "buybacks"),
    s => { rows = s.docs.map(d => ({ id: d.id, ...d.data() })); render(); },
    () => alert("No access. Check this user is in the staff collection."));
});

const add = $("add");
add.start.value = today();
const pence = () => {
  const loan = Math.round(add.loan.value * 100);
  return { loan, interest: Math.round(loan * add.rate.value / 100) };
};
add.oninput = () => {
  const { loan, interest } = pence();
  $("preview").textContent = `Interest ${money(interest)}. Repayable ${money(loan + interest)} by ${add.start.value ? nice(addDays(add.start.value, TERM)) : "…"}.`;
};
add.onsubmit = async e => {
  e.preventDefault();
  const { loan, interest } = pence();
  try {
    const made = await create({
      name: add.name.value.trim(), phone: add.phone.value.trim(), item: add.item.value.trim(),
      email: add.email.value.trim(), address: add.address.value.trim(),
      loan, interest, start: add.start.value, due: addDays(add.start.value, TERM),
      location: add.location.value.trim(), status: "open", payments: [], created: serverTimestamp()
    });
    document.dispatchEvent(new CustomEvent("buyback-created", { detail: made }));
    add.reset(); add.start.value = today(); $("preview").textContent = "";
    add.closest("details").open = false;
  } catch { alert("Could not save. Try again."); }
};

// Fill in a returning customer's details from their phone number
add.phone.onchange = () => {
  const old = rows.find(r => key(r) === add.phone.value.replace(/\D/g, ""));
  if (old) for (const f of ["name", "email", "address"]) add[f].value = old[f] || "";
};

async function act(id, type) {
  if (type === "sell") return sell(id);
  const r = rows.find(x => x.id === id);
  const amount = type === "extend" ? r.interest : type === "redeem" ? r.loan + r.interest : 0;
  let msg = type === "extend" ? `Take ${money(amount)} interest and extend ${TERM} days?`
    : type === "redeem" ? `Take ${money(amount)} and return the item?`
    : "Move this unredeemed item into stock?";
  if (!confirm(msg)) return;
  const ref = doc(db, "buybacks", id);
  try {
    await runTransaction(db, async t => {
      const d = (await t.get(ref)).data();
      if (d.status !== "open" || d.due !== r.due) throw new Error("changed");
      const change = { payments: [...d.payments, { type, amount, date: today(), at: new Date().toISOString(), by: auth.currentUser.email }] };
      if (type === "extend") change.due = addDays(d.due, TERM);
      else change.status = { redeem: "redeemed", stock: "stock" }[type];
      t.update(ref, change);
    });
  } catch { alert("Not saved. Check the record and your connection."); }
}

const TABS = {
  Open: r => r.status === "open",
  "Due soon": r => r.status === "open" && daysLeft(r.due) >= 0 && daysLeft(r.due) <= SOON,
  Overdue: r => r.status === "open" && daysLeft(r.due) < 0,
  Redeemed: r => r.status === "redeemed",
  Stock: r => r.status === "stock",
  Sold: r => r.status === "sold"
};

function render() {
  const open = rows.filter(TABS.Open);
  $("totals").textContent = `${open.length} open, ${money(open.reduce((s, r) => s + r.loan, 0))} out on loan`;
  $("tabs").innerHTML = ["Open", "Due soon", "Overdue", "Customers", "Stock", "Redeemed", "Sold"].map(k =>
    `<button class="${k === tab ? "on" : ""}" data-tab="${k}">${k} (${TABS[k] ? rows.filter(TABS[k]).length : new Set(rows.filter(r => !r.manual).map(key)).size})</button>`).join("");
  const q = $("search").value.toLowerCase();
  const match = r => `${r.name} ${r.phone} ${r.email || ""} ${r.address || ""} ${r.item} ${ref(r)} ${r.location || ""}`.toLowerCase().includes(q);
  if (auth.currentUser) {
    sessionStorage.setItem("tab", tab);
    cust === null ? sessionStorage.removeItem("cust") : sessionStorage.setItem("cust", cust);
  }
  const time = r => r.created?.toMillis?.() ?? Date.now();
  const newest = (a, b) => time(b) - time(a) || (b.no || 0) - (a.no || 0);
  let html;
  if (cust !== null) {
    const all = rows.filter(r => key(r) === cust).sort(newest);
    const live = all.filter(TABS.Open), c = all[0] || {};
    html = `<li><p><b>${esc(c.name || "")}</b>, ${esc(c.phone || "")}</p>
      <p>${esc(c.email || "No email")}</p><p>${esc(c.address || "No address")}</p>
      <p>${live.length} open, ${money(live.reduce((s, r) => s + r.loan + r.interest, 0))} repayable</p>
      <button data-new="${esc(cust)}">New buyback</button><button data-cust="">Back</button>
      <nav>${Object.keys(CUST_TABS).map(k => `<button class="${k === ctab ? "on" : ""}" data-ctab="${k}">${k} (${all.filter(CUST_TABS[k]).length})</button>`).join("")}</nav></li>` +
      (all.filter(CUST_TABS[ctab]).map(card).join("") || "<li>Nothing here.</li>");
  } else if (tab === "Customers") {
    const people = new Map(rows.filter(r => !r.manual && match(r)).map(r => [key(r), r]));
    html = [...people].sort((a, b) => a[1].name.localeCompare(b[1].name)).map(([k, r]) => {
      const live = rows.filter(x => key(x) === k && TABS.Open(x));
      const late = live.filter(TABS.Overdue).length;
      return `<li class="${late ? "late" : ""}"><button data-cust="${esc(k)}">${esc(r.name)}</button>
        <p>${esc(r.phone)}. ${live.length} open, <span class="status">${late} overdue</span></p></li>`;
    }).join("");
  } else {
    const shown = rows.filter(TABS[tab]).filter(match).sort(newest);
    html = tab === "Stock" ? stockCards(match) : shown.map(card).join("");
    if (tab === "Stock") html = `<li><b>${shown.length} items in stock, cost ${money(shown.reduce((s, r) => s + r.loan, 0))}</b></li>` + html;
  }
  $("list").innerHTML = html || "<li>Nothing here.</li>";
}

const group = r => r.item.trim().toLowerCase();
const inStock = k => rows.filter(r => r.status === "stock" && group(r) === k).sort((a, b) => (a.no || 0) - (b.no || 0));
const gone = r => r.payments.some(p => p.type === "removed");
function stockCards(match) {
  const all = rows.filter(r => r.status === "stock" || r.status === "sold");
  return [...new Set(all.filter(match).map(group))].map(k => {
    const have = inStock(k), sold = all.filter(r => r.status === "sold" && group(r) === k);
    if (!have.length && sold.every(gone)) return "";
    if (have.length === 1 && !have[0].manual) return card(have[0]);
    const r = have[0] || sold[0];
    return `<li${have.length ? ` data-id="${r.id}"` : ""}><p><b>${esc(r.item)}</b></p>
      <p>Quantity in stock: <b>${have.length}</b></p>
      ${have.length ? `<p>Tickets: ${have.map(ref).join(", ")}<br>Total cost ${money(have.reduce((s, x) => s + x.loan, 0))}</p>
      <button data-act="sell" data-id="${r.id}">Mark sold</button>` : "<p>Sold out</p>"}
      <button data-more="${r.id}">Add more</button>
      ${have.length ? "" : `<button data-gone="${r.id}">Remove item</button>`}</li>`;
  }).join("");
}

const sellBox = document.createElement("dialog");
sellBox.style.cssText = "width:94%;max-width:28rem;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:12px";
document.body.append(sellBox);
function sell(id) {
  const first = rows.find(x => x.id === id), have = inStock(group(first));
  sellBox.innerHTML = `<form><h3>${esc(first.item)}</h3>
    <label>Price sold £ (each) <input name="price" type="number" min="0.01" step="0.01" required value="${first.price ? first.price / 100 : ""}"></label>
    <label>Quantity sold <input name="qty" type="number" min="1" max="${have.length}" step="1" value="1" required></label>
    <button class="main">Mark sold</button> <button type="button">Cancel</button></form>`;
  const form = sellBox.querySelector("form");
  form.querySelector('[type="button"]').onclick = () => sellBox.close();
  form.onsubmit = async e => {
    e.preventDefault();
    const button = form.querySelector(".main"), amount = Math.round(form.elements.price.value * 100);
    button.disabled = true;
    try {
      await runTransaction(db, async t => {
        const refs = have.slice(0, Number(form.elements.qty.value)).map(x => doc(db, "buybacks", x.id));
        const docs = [];
        for (const x of refs) docs.push((await t.get(x)).data());
        if (docs.some(d => d.status !== "stock")) throw new Error("changed");
        docs.forEach((d, i) => t.update(refs[i], { status: "sold", payments: [...d.payments, { type: "sell", amount, date: today(), at: new Date().toISOString(), by: auth.currentUser.email }] }));
      });
      sellBox.close();
    } catch { alert("Not saved. Check the record and your connection."); button.disabled = false; }
  };
  sellBox.showModal();
}

async function addMore(id) {
  const r = rows.find(x => x.id === id);
  const qty = Math.floor(Number(prompt("How many to add? (1 to 50)", "1")));
  if (!(qty >= 1 && qty <= 50)) return;
  try {
    for (let i = 0; i < qty; i++) await create({
      manual: true, name: "Shop stock", phone: "-", email: "", address: "", item: r.item,
      loan: r.loan, interest: 0, start: today(), due: today(), status: "stock", payments: [],
      created: serverTimestamp(), ...(r.price && { price: r.price })
    });
  } catch { alert("Could not add them all. Check the quantity."); }
}

async function removeItem(id) {
  const k = group(rows.find(x => x.id === id));
  if (!confirm("Remove this item from the Stock tab? Sales records are kept.")) return;
  const refs = rows.filter(r => r.status === "sold" && group(r) === k && !gone(r)).map(r => doc(db, "buybacks", r.id));
  try {
    await runTransaction(db, async t => {
      const docs = [];
      for (const x of refs) docs.push((await t.get(x)).data());
      docs.forEach((d, i) => t.update(refs[i], { payments: [...d.payments, { type: "removed", amount: 0, date: today(), at: new Date().toISOString(), by: auth.currentUser.email }] }));
    });
  } catch { alert("Not removed. Check your connection."); }
}

function card(r) {
  if (r.manual) return `<li data-id="${r.id}" data-ref="${ref(r)}">
      <p><b>${esc(r.item)}</b> (ticket ${ref(r)})</p>
      ${stamp(r)}${where(r)}
      <p>Shop stock. Cost ${money(r.loan)}, added ${nice(r.start)}. ${r.status === "sold" ? "Sold" : "In stock"}</p>
      ${r.status === "stock" ? `<button data-act="sell" data-id="${r.id}">Mark sold</button>` : ""}
    </li>`;
    const n = daysLeft(r.due), isOpen = r.status === "open";
    const cls = r.status === "redeemed" ? "redeemed" : !isOpen ? "" : n < 0 ? "late" : n <= SOON ? "soon" : "";
    const status = !isOpen ? r.status : n < 0 ? `${-n} days overdue` : n === 0 ? "Due today" : `${n} days left`;
    const stocked = r.status === "stock";
    const paid = r.payments.filter(p => p.type === "extend");
    return `<li class="${cls}" data-id="${r.id}" data-ref="${ref(r)}">
      <p><button data-cust="${esc(key(r))}">${esc(r.name)}</button>, <a href="tel:${esc(r.phone)}">${esc(r.phone)}</a></p>
      <p>${esc(r.item)} (ticket ${ref(r)})</p>
      ${stamp(r)}${where(r)}
      <p>Loan ${money(r.loan)}, interest ${money(r.interest)}, repayable <b>${money(r.loan + r.interest)}</b></p>
      <p>Taken ${nice(r.start)}, due ${nice(r.due)}. <span class="status">${status}</span></p>
      ${paid.length ? `<p>Extended ${paid.length} time(s), ${money(paid.reduce((s, p) => s + p.amount, 0))} interest paid</p>` : ""}
      ${isOpen ? `<button data-act="extend" data-id="${r.id}">Extend</button>
      <button data-act="redeem" data-id="${r.id}">Redeem</button>
      ${n < 0 ? `<button data-act="stock" data-id="${r.id}">Send to stock</button>` : ""}` : ""}
      ${stocked ? `<button data-act="sell" data-id="${r.id}">Mark sold</button>` : ""}
    </li>`;
}

// Pick an existing customer on the Add buyback form
add.insertAdjacentHTML("afterbegin", `<label>Existing customer <input name="find" type="search" placeholder="Name, phone or address"></label><div id="found"></div>`);
function pick(k) {
  const c = rows.find(r => key(r) === k);
  for (const f of ["name", "phone", "email", "address"]) add[f].value = c[f] || "";
  add.find.value = "";
  $("found").innerHTML = "";
}
add.find.oninput = () => {
  const q = add.find.value.trim().toLowerCase();
  const people = new Map(rows.filter(r => !r.manual && q && `${r.name} ${r.phone} ${r.address || ""}`.toLowerCase().includes(q)).map(r => [key(r), r]));
  $("found").innerHTML = [...people].slice(0, 6).map(([k, r]) =>
    `<button type="button" data-pick="${esc(k)}" style="display:block;width:100%;text-align:left">${esc(r.name)}, ${esc((r.address || "no address").split(",")[0])}, ${esc(r.phone)}</button>`).join("");
};
$("found").onclick = e => { if (e.target.dataset.pick !== undefined) pick(e.target.dataset.pick); };
$("list").addEventListener("click", e => {
  const k = e.target.dataset.new;
  if (k === undefined) return;
  pick(k);
  add.closest("details").open = true;
  add.scrollIntoView();
});

// Add stock that didn't come from a buyback
add.closest("details").insertAdjacentHTML("afterend", `<details class="panel"><summary>Add stock</summary>
  <form id="addStock">
    <label>Item (include serial or IMEI) <input name="item" required></label>
    <label>Cost to you £ (each) <input name="cost" type="number" min="0" step="0.01" required></label>
    <label>Quantity <input name="qty" type="number" min="1" max="50" step="1" value="1" required></label>
    <button class="main">Save to stock</button>
  </form></details>`);
$("addStock").onsubmit = async e => {
  e.preventDefault();
  const f = e.target, button = f.querySelector("button");
  button.disabled = true;
  try {
    for (let i = 0; i < Number(f.qty.value); i++) await create({
      manual: true, name: "Shop stock", phone: "-", email: "", address: "", item: f.item.value.trim(),
      loan: Math.round(f.cost.value * 100), interest: 0, start: today(), due: today(),
      location: f.location.value.trim(), status: "stock", payments: [], created: serverTimestamp()
    });
    f.reset();
    f.closest("details").open = false;
    tab = "Stock";
    cust = null;
    render();
  } catch { alert("Could not save all items. Check the Stock tab before trying again."); }
  button.disabled = false;
};

$("search").oninput = () => { cust = null; render(); };
$("tabs").onclick = e => { if (e.target.dataset.tab) { tab = e.target.dataset.tab; cust = null; render(); } };
$("list").onclick = e => { const { act: a, id, cust: c, ctab: t } = e.target.dataset;
  if (a) act(id, a);
  else if (t) { ctab = t; sessionStorage.setItem("ctab", t); render(); }
  else if (c !== undefined) { cust = c || null; ctab = "Open"; sessionStorage.setItem("ctab", ctab); render(); } };
$("list").addEventListener("click", e => {
  const { more, gone: remove } = e.target.dataset;
  if (more) addMore(more);
  if (remove) removeItem(remove);
});

// Storage location boxes, with the shop's places as suggestions
const PLACES = ["Safe", "Bay 1", "Phone box 1", "Phone box 2", "Back wall", "Upstairs", "Under 4"];
document.body.insertAdjacentHTML("beforeend", `<datalist id="places">${PLACES.map(p => `<option value="${p}">`).join("")}</datalist>`);
for (const form of [$("add"), $("addStock")])
  form.item.closest("label").insertAdjacentHTML("afterend", `<label>Storage location (optional) <input name="location" list="places" placeholder="e.g. Safe, Bay 1, Phone box 1"></label>`);
