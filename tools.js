import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, onSnapshot, setDoc, writeBatch, runTransaction, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Shop details. Add the returns policy between the quotes when agreed
const SHOP = { name: "Cash Buys", address: "36 King Street, Bridlington YO15 2DQ", phone: "07380 721938", returns: "All electrical items come with a 90 day fault warranty. Any items deemed to have a fault will need to be subjected to a 24 hour test to verify the fault. Any item that is found to have a fault will be repaired or replaced first. If no such action can be taken then a credit note will be offered, or a refund to the value of the item at the time of purchase. This is subject to the findings and discretion of the management. Your statutory rights are not affected.", vatNumber: "" };
const ref = r => r.no ? "CB#" + r.no : r.id.slice(0, 6);

const auth = getAuth(getApp()), db = getFirestore(getApp());
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = p => "£" + (p / 100).toFixed(2);
const nice = d => d.split("-").reverse().join("/");
const today = () => new Date().toLocaleDateString("en-CA");
const digits = s => String(s).replace(/\D/g, "");
const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
let rows = [], stop, owner = false;

const el = (tag, html, cls = "") => { const e = document.createElement(tag); e.innerHTML = html; e.className = cls; return e; };
const banner = el("div", "");
const day = el("details", "<summary>Today's totals</summary><div></div>", "panel");
const data = el("details", `<summary>Excel export and import</summary>
  <p><button id="export">Download backup</button></p>
  <label>Import a CSV file <input id="import" type="file" accept=".csv"></label>
  <h3>Recently imported</h3><div class="recent"></div>`, "panel");
data.hidden = true;
$("totals").after(banner, day);
$("app").append(data);
const sheet = el("div", ""); sheet.id = "print"; document.body.append(sheet);
document.head.insertAdjacentHTML("beforeend", `<style>#print{display:none}#print.show{display:block;position:fixed;inset:0;overflow:auto;background:#fff;color:#000;padding:16px;z-index:99}@page{size:A4;margin:15mm}
@media print{body>*{display:none!important}body{background:#fff;color:#000}#print{display:block!important;position:static!important;font-size:13px}#print nav{display:none}}</style>`);

// Alerts and end of day
function summary() {
  const open = rows.filter(r => r.status === "open");
  const left = r => (Date.parse(r.due) - Date.parse(today())) / 864e5;
  const late = open.filter(r => left(r) < 0).length, soon = open.filter(r => left(r) >= 0 && left(r) <= 7).length;
  banner.innerHTML = (late ? `<button data-go="Overdue" style="color:var(--late)">${late} overdue</button> ` : "") +
    (soon ? `<button data-go="Due soon" style="color:var(--soon)">${soon} due this week</button>` : "");
  const pays = rows.flatMap(r => r.payments).filter(p => p.date === today());
  const total = t => sum(pays.filter(p => p.type === t), p => p.amount);
  const lent = sum(rows.filter(r => !r.manual && r.start === today()), r => r.loan);
  const taken = total("extend") + total("redeem") + total("sell");
  day.querySelector("div").innerHTML = `<p>Lent out: <b>${money(lent)}</b><br>Extension fees: ${money(total("extend"))}<br>
    Redeemed: ${money(total("redeem"))}<br>Sales: ${money(total("sell"))}<br>Taken in: <b>${money(taken)}</b><br>Net: ${money(taken - lent)}</p>`;
}
banner.onclick = e => {
  if (!e.target.dataset.go) return;
  $("buybacks") && ($("buybacks").open = true);
  document.querySelector(`[data-tab="${e.target.dataset.go}"]`)?.click();
  $("tabs").scrollIntoView({ behavior: "smooth" });
};

// Printing
const print = (html, bare) => {
  sheet.innerHTML = `<nav><button data-print>Print</button><button data-shut>Close</button></nav>` + (bare ? "" : `${LOGO}<h2>${esc(SHOP.name)}</h2><p>${esc(SHOP.address)}, ${esc(SHOP.phone)}</p>`) + html;
  sheet.classList.add("show");
  sheet.scrollTop = 0;
};
// Open the print settings straight from the tap, with no new tab
window.printSheet = () => window.print();
sheet.onclick = e => {
  if (e.target.dataset.print !== undefined) window.printSheet();
  if (e.target.dataset.shut !== undefined) sheet.classList.remove("show");
};
const sign = t => `<p style="margin-top:28px">${t}: ______________________________</p>`;
const LOGO = `<img src="logo.jpeg" alt="Cash Buys" style="width:30mm">`;
const OWNS = "By signing this contract you confirm that you are the legal owner of the product/s and you have the legal right to sell this item/s. You also confirm that the item/s are to the best of your knowledge in good working order and have no debt standing upon the product/s.";
window.buyBack = `${OWNS} Upon sale of the listed item/s, Cash Buys grants you the option to come back within 28 days to repurchase the item/s for the arranged buy back fee we have agreed upon.`;
const terms = (r, copy) => `<h3>${copy}: contract ${esc(r.ref)}</h3>
  <p>Name and address: ${esc(r.name)}, ${esc(r.address)}<br>Phone: ${esc(r.phone)}</p>
  <p>Date: ${nice(r.start)}<br>Sale amount: <b>${money(r.loan)}</b><br>Product: ${esc(r.item)}</p>
  <p>Buy back fee: <b>${money(r.loan + r.interest)}</b> by <b>${nice(r.due)}</b></p>
  <p>${window.buyBack}</p>
  ${sign("Representing Cash Buys")}${sign("Customer signature")}${sign("ID seen")}`;

// Outright purchase (no buy back)
const buy = el("details", `<summary>Sales contract (outright purchase)</summary><form>
  <label>Existing customer <input name="find" type="search" placeholder="Name, phone or address"></label><div class="found"></div>
  <p><button type="button" data-fresh>New customer</button></p>
  <label>Name <input name="who" required></label>
  <label>Phone <input name="tel" type="tel" required></label>
  <label>Address <input name="addr" required></label>
  <label>Sale amount £ <input name="amount" type="number" min="0.01" step="0.01" required></label>
  <label>Product (include serial or IMEI) <input name="item" required></label>
  <button class="main">Sign and print</button></form>`, "panel");
$("app").append(buy);
const sf = buy.querySelector("form"), hits = buy.querySelector(".found");
let matches = [];
const fillSale = c => {
  sf.elements.who.value = c.name || ""; sf.elements.tel.value = c.phone || ""; sf.elements.addr.value = c.address || "";
};
sf.elements.find.oninput = () => {
  const q = sf.elements.find.value.trim().toLowerCase();
  const all = [...rows.filter(r => !r.manual), ...agreements];
  // One entry per customer, keeping any detail saved on any of their records
  const people = new Map();
  for (const r of all) {
    const k = digits(r.phone) || r.name, p = people.get(k) || {};
    people.set(k, { name: p.name || r.name, phone: p.phone || r.phone, address: p.address || r.address });
  }
  matches = [...people.values()].filter(p => q && `${p.name} ${p.phone} ${p.address || ""}`.toLowerCase().includes(q)).slice(0, 6);
  if (matches.length === 1) fillSale(matches[0]); // only one match: fill straight away
  hits.innerHTML = matches.map((r, i) => `<button type="button" data-i="${i}" style="display:block;width:100%;text-align:left">${esc(r.name)}, ${esc((r.address || "no address").split(",")[0])}, ${esc(r.phone)}</button>`).join("");
};
sf.addEventListener("click", e => {
  const { i, fresh } = e.target.dataset;
  if (i === undefined && fresh === undefined) return;
  const c = matches[i] || {};
  fillSale(c);
  sf.elements.find.value = ""; hits.innerHTML = "";
  if (fresh !== undefined) sf.elements.who.focus();
});
const saleHtml = a => `<p>Name and address: ${esc(a.name)}, ${esc(a.address)}<br>Phone: ${esc(a.phone)}</p>
  <p>Date: ${nice(a.start)}<br>Sale amount: <b>${money(a.loan)}</b><br>Product: ${esc(a.item)}</p>
  <p>${OWNS} You understand that this is for the full sale of the item/s and the item/s will legally be owned by Cash Buys from the date shown.</p>
  ${sign("Representing Cash Buys")}${sign("Customer signature")}`;

const pads = el("dialog", "");
pads.style.cssText = "width:94%;max-width:32rem;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:12px";
document.body.append(pads);
sf.onsubmit = e => {
  e.preventDefault();
  const f = sf.elements, id = "sale_" + Date.now();
  const sale = { type: "sale", ref: "Sale " + nice(today()), no: 0, name: f.who.value.trim(), phone: f.tel.value.trim(), address: f.addr.value.trim(),
    item: f.namedItem("item").value.trim(), loan: Math.round(f.amount.value * 100), start: today() };
  print(saleHtml(sale));
  const canvas = who => `<p><b>${who} signature</b></p><canvas data-who="${who}" width="600" height="220" style="width:100%;background:#fff;touch-action:none"></canvas>`;
  pads.innerHTML = `${saleHtml(sale).split('<p style')[0]}${canvas("Customer")}${canvas("Staff")}
    <p><button class="main" data-ok>Save and print</button> <button data-no>Cancel</button></p>`;
  const drawn = {};
  for (const c of pads.querySelectorAll("canvas")) {
    const g = c.getContext("2d");
    let down = false;
    const at = v => { const r = c.getBoundingClientRect(); return [(v.clientX - r.left) * 600 / r.width, (v.clientY - r.top) * 220 / r.height]; };
    c.onpointerdown = v => { down = true; g.lineWidth = 3; g.beginPath(); g.moveTo(...at(v)); };
    c.onpointermove = v => { if (down) { g.lineTo(...at(v)); g.stroke(); drawn[c.dataset.who] = true; } };
    c.onpointerup = c.onpointercancel = () => down = false;
  }
  pads.querySelector("[data-no]").onclick = () => { pads.close(); sheet.classList.remove("show"); };
  pads.querySelector("[data-ok]").onclick = async () => {
    if (!drawn.Customer || !drawn.Staff) return alert("Both the customer and staff need to sign.");
    const image = who => pads.querySelector(`canvas[data-who="${who}"]`).toDataURL();
    const signed = { image: image("Customer"), staffImage: image("Staff"), staffName: auth.currentUser.email, by: auth.currentUser.email };
    pads.close();
    apply(signed);
    window.printSheet();
    try {
      await setDoc(doc(db, "signatures", id), { ...signed, at: serverTimestamp() });
      await setDoc(doc(db, "agreements", id), { ...sale, by: auth.currentUser.email, at: serverTimestamp() });
      sf.reset();
    } catch (err) { alert("Sales contract not saved: " + (err.code || err.message)); }
  };
  pads.showModal();
};

// Fill signatures, date and ID onto the agreement on screen
async function fill(id, phone) {
  const read = async (c, k) => (await getDoc(doc(db, c, k)).catch(() => null))?.data?.();
  const signed = await read("signatures", id), checked = await read("customerids", digits(phone));
  apply(signed, checked);
}
function apply(signed, checked) {
  const picture = src => `<img src="${esc(src)}" alt="Signature" style="width:60mm;vertical-align:bottom;border-bottom:1px solid #000">`;
  const lines = {};
  if (signed?.image) {
    lines["Customer signature"] = picture(signed.image);
    lines["Representing Cash Buys"] = (signed.staffImage ? picture(signed.staffImage) + " " : "") + esc(signed.staffName || signed.by);
  }
  if (checked) lines["ID seen"] = `&#10004; Verified: ${esc(checked.type)} ending ${esc(checked.last4)}`;
  for (const p of sheet.querySelectorAll("p")) {
    const label = Object.keys(lines).find(k => p.textContent.startsWith(k + ":"));
    if (label) p.innerHTML = `${label}: ${lines[label]}`;
  }
}
window.applyAgreement = apply;
const agreement = async r => {
  if (r.type === "sale") {
    print(saleHtml(r));
    const s = (await getDoc(doc(db, "signatures", r.id)).catch(() => null))?.data?.();
    return apply(s);
  }
  print(terms(r, "Shop copy") + `<div style="break-before:page">${LOGO}<h2>${esc(SHOP.name)}</h2><p>${esc(SHOP.address)}, ${esc(SHOP.phone)}</p>${terms(r, "Customer copy")}</div>`);
  if (r.id) await fill(r.id, r.phone); // a brand new buyback is filled after signing
};

// Loan agreements list
const papers = el("details", `<summary>Loan agreements</summary><input type="search" placeholder="Search name, ticket, item or phone"><div></div>`, "panel");
$("app").append(papers);
let agreements = [], stopPapers;
function listPapers() {
  const q = papers.querySelector("input").value.toLowerCase();
  papers.querySelector("div").innerHTML = agreements
    .filter(a => `${a.name} ${a.ref} ${a.item} ${a.phone}`.toLowerCase().includes(q))
    .sort((a, b) => b.no - a.no)
    .map(a => `<p><b>${esc(a.ref)}</b> ${esc(a.name)}, ${esc(a.item)}, ${nice(a.start)} <button data-paper="${a.id}">View / print</button></p>`).join("") || "<p>None found.</p>";
}
papers.addEventListener("input", listPapers);
papers.addEventListener("click", e => {
  const a = agreements.find(x => x.id === e.target.dataset.paper);
  if (a) agreement(a);
});
document.addEventListener("buyback-created", async e => {
  const r = e.detail;
  const copy = { no: r.no, ref: ref(r), name: r.name, address: r.address, phone: r.phone, item: r.item, loan: r.loan, interest: r.interest, start: r.start, due: r.due };
  agreement(copy);
  try { await setDoc(doc(db, "agreements", r.id), { ...copy, by: auth.currentUser.email, at: serverTimestamp() }); }
  catch { alert("Buyback saved, but the digital agreement was not. Check the rules."); }
});

// Receipt for a stock item
const till = el("dialog", "");
till.style.cssText = "width:94%;max-width:28rem;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:12px";
document.body.append(till);
function receiptForm(r) {
  const sale = r.status === "stock" || r.status === "sold";
  const pay = sale ? r.payments.findLast(p => p.type === "sell") : r.payments.at(-1);
  if (!sale && !pay) return alert("No payments on this ticket yet.");
  const amount = pay?.amount ?? r.price;
  till.innerHTML = `<form><h3>Receipt ${esc(ref(r))}</h3>
    <label>Amount £ <input name="amount" type="number" min="0" step="0.01" required value="${amount ? amount / 100 : ""}"></label>
    <label>Date <input name="date" type="date" required value="${pay?.date || today()}"></label>
    <label>Details <input name="details" required value="${esc(r.item)}"></label>
    <label><input type="radio" name="method" value="Cash" required style="width:auto;min-height:0"> Paid by cash</label>
    <label><input type="radio" name="method" value="Card" style="width:auto;min-height:0"> Paid by card</label>
    ${sale ? `<label><input type="checkbox" name="vat"> Add 20% VAT on top</label>` : ""}
    <button class="main">Show receipt</button> <button type="button">Cancel</button></form>`;
  till.querySelector('[type="button"]').onclick = () => till.close();
  till.querySelector("form").onsubmit = e => {
    e.preventDefault();
    const f = e.target.elements;
    const net = Math.round(f.amount.value * 100), vat = f.vat?.checked ? Math.round(net * 0.2) : 0;
    const box = m => (f.method.value === m ? "&#9746; " : "&#9744; ") + m;
    till.close();
    print(`<h3>Receipt ${esc(ref(r))}</h3><p>${esc(f.details.value)}</p><p>Date: ${nice(f.date.value)}</p>` +
      (vat ? `<p>Net: ${money(net)}<br>VAT (20%): ${money(vat)}${SHOP.vatNumber ? "<br>VAT number: " + esc(SHOP.vatNumber) : ""}</p>` : "") +
      `<p>Total paid: <b>${money(net + vat)}</b></p><p>${box("Cash")} &nbsp; ${box("Card")}</p>` +
      (sale ? `<h3>Returns policy</h3><p>${esc(SHOP.returns)}</p>` : ""));
    window.printSheet();
  };
  till.showModal();
}

// Names longer than 24 characters get a landscape label
const labelHtml = (r, title, price) => {
  const wide = title.trim().length > 24;
  return `<div style="width:${wide ? 100 : 60}mm;max-width:100%;margin:4mm auto;padding:4mm;border:1.2mm solid #000;background:#fff;color:#000;text-align:center;font-family:Arial,sans-serif;display:flex;flex-direction:${wide ? "row" : "column"};align-items:center;gap:3mm;break-inside:avoid;-webkit-print-color-adjust:exact;print-color-adjust:exact">
    <img src="logo.jpeg" alt="Cash Buys" style="width:${wide ? "40%" : "100%"};display:block">
    <div style="flex:1;min-width:0;width:100%">
      <div style="font-size:${wide ? 18 : 22}px;text-transform:uppercase;overflow-wrap:anywhere">${esc(title.trim())}</div>
      <div style="font-size:${wide ? 52 : 64}px;line-height:1.1;color:#e8332a">£${price % 100 ? (price / 100).toFixed(2) : price / 100}</div>
      <div style="font-size:9px;margin-top:2mm">${esc(SHOP.address)}<br>Ref ${esc(ref(r))}</div>
    </div></div>`;
};

function labelForm(r) {
  till.innerHTML = `<form><h3>Label ${esc(ref(r))}</h3>
    <label>Item name <input name="title" required maxlength="80" value="${esc(r.item)}"></label>
    <label>Price £ <input name="price" type="number" min="0.01" step="0.01" required value="${r.price ? r.price / 100 : ""}"></label>
    <div class="preview" style="margin:.6rem 0"></div>
    <button class="main">Print label</button> <button type="button">Cancel</button></form>`;
  till.querySelector('[type="button"]').onclick = () => till.close();
  const form = till.querySelector("form");
  const preview = () => form.querySelector(".preview").innerHTML =
    labelHtml(r, form.elements.title.value, Math.round(form.elements.price.value * 100));
  form.oninput = preview;
  preview();
  form.onsubmit = e => {
    e.preventDefault();
    const price = Math.round(e.target.elements.price.value * 100);
    const title = e.target.elements.title.value.trim();
    till.close();
    print(labelHtml(r, title, price), true);
    // Only owners may save the price to the record
    if (owner && price !== r.price) setPrice(r, price).catch(() => alert("Label shown, but the price was not saved."));
  };
  till.showModal();
}

// Save an asking price and record who changed it
async function setPrice(r, price) {
  const same = rows.filter(x => x.status === "stock" && x.item.trim().toLowerCase() === r.item.trim().toLowerCase());
  for (const x of same) await savePrice(x, price);
}
async function savePrice(r, price) {
  const item = doc(db, "buybacks", r.id), log = doc(collection(item, "history"));
  const me = await getDoc(doc(db, "staff", auth.currentUser.uid));
  const { id, ...before } = r;
  const batch = writeBatch(db);
  batch.update(item, { price, lastEdit: log.id });
  batch.set(log, { before, after: { ...before, price, lastEdit: log.id }, by: auth.currentUser.uid,
    byName: me.data()?.name || auth.currentUser.email, reason: "Asking price set", at: serverTimestamp() });
  await batch.commit();
}

// ID record for a customer, saved against their phone number
async function idForm(phone) {
  const item = doc(db, "customerids", phone);
  const old = (await getDoc(item)).data?.();
  const locked = old && !owner;
  till.innerHTML = `<form><h3>ID record</h3>
    ${old ? `<p>On file: ${esc(old.type)} ending ${esc(old.last4)}, checked by ${esc(old.by)}</p>` : "<p>No ID on file.</p>"}
    ${locked ? "<p>Only an owner can change this.</p>" : `
    <label>ID type <select name="type">${["Driving licence", "Passport", "Other photo ID"].map(v => `<option ${v === old?.type ? "selected" : ""}>${v}</option>`).join("")}</select></label>
    <label>LAST 4 characters only <input name="last4" required minlength="4" maxlength="4" autocomplete="off" value="${esc(old?.last4)}"></label>
    <label><input type="checkbox" name="seen" required style="width:auto;min-height:0"> I have checked the original ID</label>
    <button class="main">Save ID</button>`} <button type="button">Close</button></form>`;
  till.querySelector('[type="button"]').onclick = () => till.close();
  till.querySelector("form").onsubmit = async e => {
    e.preventDefault();
    const f = e.target.elements;
    try {
      await setDoc(item, { type: f.type.value, last4: f.last4.value, by: auth.currentUser.email, at: serverTimestamp() });
      till.close();
      alert("ID saved.");
    } catch { alert("Not saved. Check the rules are published."); }
  };
  till.showModal();
}

const actions = {
  form: r => agreement({ ...r, ref: ref(r) }),
  receipt: r => receiptForm(r),
  label: r => labelForm(r),
  price: async r => {
    const v = Math.round(Number(prompt("Asking price £", r.price ? r.price / 100 : "")) * 100);
    if (v > 0 && v !== r.price) await setPrice(r, v);
  },
  whatsapp: r => { location.href = window.waLink(r); }

};

window.waLink = r => `https://wa.me/${digits(r.phone).replace(/^0/, "").replace(/^(?=7\d{9}$)/, "44")}?text=` + encodeURIComponent(
  `Hi ${r.name}, your ${r.item} is due on ${nice(r.due)}. Buy back for ${money(r.loan + r.interest)} or extend for ${money(r.interest)}. ${SHOP.name}`);

// Extra buttons and customer summary on the list
function decorate() {
  for (const li of $("list").children) {
    const head = li.querySelector("[data-new]");
    if (head) {
      li.querySelector(".idok")?.remove();
      const id = ids[head.dataset.new];
      if (id) li.querySelector("p").insertAdjacentHTML("afterend", `<p class="idok" style="color:var(--brand)"><b>&#10004; ID verified</b> (${esc(id.type)} ending ${esc(id.last4)})</p>`);
    }
    if (head && !li.querySelector("[data-idcheck]"))
      head.insertAdjacentHTML("beforebegin", `<button data-idcheck="${esc(head.dataset.new)}">ID check</button>`);
    if (head && !li.querySelector(".sum")) {
      const mine = rows.filter(r => !r.manual && digits(r.phone) === head.dataset.new);
      li.append(el("p", `Total borrowed ${money(sum(mine, r => r.loan))}, extended ${mine.flatMap(r => r.payments).filter(p => p.type === "extend").length} time(s), ${mine.filter(r => r.status === "stock" || r.status === "sold").length} not redeemed`, "sum"));
    }
    const r = rows.find(v => v.id === li.dataset.id);
    if (!r) continue;
    li.querySelector(".extra")?.remove(); // redraw so a new price shows straight away
    const b = (x, label) => `<button data-x="${x}" data-t="${r.id}">${label}</button>`;
    li.insertAdjacentHTML("beforeend", `<div class="extra">` +
      (r.price && (r.status === "stock" || r.status === "sold") ? `<p>Asking price <b>${money(r.price)}</b></p>` : "") +
      (r.manual ? "" : b("form", "Print form")) + (!r.manual || r.status !== "open" ? b("receipt", "Receipt") : "") +
      (r.status === "open" ? b("whatsapp", "WhatsApp") : "") +
      (r.status === "stock" ? b("label", "Label") + (owner ? b("price", r.price ? "Change price" : "Set price") : "") : "") + "</div>");
  }
}
new MutationObserver(decorate).observe($("list"), { childList: true });
$("list").addEventListener("click", async e => {
  const { x, t, idcheck } = e.target.dataset;
  if (idcheck !== undefined) return idForm(idcheck).catch(() => alert("Could not open the ID record."));
  const r = x && rows.find(v => v.id.startsWith(t));
  if (r) try { await actions[x](r); } catch { alert("That did not work."); }
});

// Serial / IMEI warning
const warn = el("p", ""); warn.style.color = "var(--late)";
$("add").item.closest("label").after(warn);
$("add").item.addEventListener("input", e => {
  const codes = s => (s.toUpperCase().match(/[A-Z0-9]{6,}/g) || []).filter(w => /\d{4}/.test(w));
  const typed = codes(e.target.value);
  const hit = rows.find(r => codes(r.item).some(c => typed.includes(c)));
  warn.textContent = hit ? `Seen before: ${hit.item}, ${hit.name}, ${nice(hit.start)} (${hit.status})` : "";
});

// ID box on the Add buyback form
const idBox = el("div", `<p class="ok" hidden></p>
  <div class="ask"><label><input type="checkbox" name="idok" style="width:auto;min-height:0"> ID checked</label>
  <div class="more" hidden><label>ID type <select name="idtype"><option>Driving licence</option><option>Passport</option><option>Other photo ID</option></select></label>
  <label>LAST 4 characters only <input name="idlast4" minlength="4" maxlength="4" autocomplete="off"></label></div></div>`);
$("add").phone.closest("label").after(idBox);
let ids = {}, stopIds;
function showId() {
  const found = ids[digits($("add").phone.value)], ticked = $("add").idok.checked && !found;
  const ok = idBox.querySelector(".ok");
  ok.hidden = !found;
  ok.innerHTML = found ? `<b style="color:var(--brand)">&#10004; ID verified</b> (${esc(found.type)} ending ${esc(found.last4)})` : "";
  idBox.querySelector(".ask").hidden = !!found;
  idBox.querySelector(".more").hidden = !ticked;
  $("add").idlast4.required = ticked;
}
["input", "change", "reset"].forEach(n => $("add").addEventListener(n, () => setTimeout(showId)));
document.addEventListener("click", () => setTimeout(showId)); // after picking an existing customer
document.addEventListener("buyback-created", e => {
  const f = $("add"), phone = digits(e.detail.phone);
  if (!f.idok.checked || ids[phone] || !phone) return;
  setDoc(doc(db, "customerids", phone), { type: f.idtype.value, last4: f.idlast4.value, by: auth.currentUser.email, at: serverTimestamp() })
    .catch(() => alert("Buyback saved, but the ID record was not."));
});

// Excel export and import
const HEAD = ["Name", "Phone", "Email", "Address", "Item", "Loan", "Interest", "Taken", "Due", "Status"];
const save = (name, table) => {
  const cell = v => { v = String(v ?? ""); if (/^[=+\-@0]/.test(v)) v = "\t" + v; return `"${v.replace(/"/g, '""')}"`; };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + table.map(r => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
  a.download = name;
  a.click();
};
$("export").onclick = () => save(`cash-buys-${today()}.csv`, [HEAD, ...rows.map(r =>
  [r.name, r.phone, r.email, r.address, r.item, r.loan / 100, r.interest / 100, r.start, r.due, r.status])]);
const parse = text => {
  const out = [[""]]; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], row = out.at(-1);
    if (c === '"') { if (quoted && text[i + 1] === '"') { row[row.length - 1] += c; i++; } else quoted = !quoted; }
    else if (c === "," && !quoted) row.push("");
    else if (c === "\n" && !quoted) out.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  return out.filter(r => r.join("").trim());
};
const date = s => {
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const d = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : s;
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d)) ? d : null;
};
const pence = s => Math.round(Number(s.replace(/[^\d.]/g, "")) * 100);
// Columns: date, item, amount, buy back, code, serial, due, H redeemed, I extended, J not redeemed, location,
// then optional status (white, green, yellow or red), customer and phone
const COLOUR = { white: "open", green: "redeemed", yellow: "extended", red: "stock" };
const plus28 = d => new Date(Date.parse(d) + 28 * 864e5).toISOString().slice(0, 10);
$("import").onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = "";
  if (!/\.csv$/i.test(file.name)) return alert("Save the sheet as CSV first (File, Save As, CSV).");
  const text = await file.text(), add = [], change = [], skipped = [];
  let name, phone, same = 0;
  for (const [i, l] of parse(text).entries()) {
    const c = Array.from({ length: 14 }, (_, j) => (l[j] || "").trim());
    const start = date(c[0]);
    if (!start) continue; // headings and blank rows
    const loan = pence(c[2]), total = pence(c[3]), due = date(c[6]);
    if (!c[1] || !(loan > 0)) { skipped.push(i + 1); continue; }
    const item = [c[1], c[4], c[5]].filter(Boolean).join(" ") + (c[10] ? ` (${c[10]})` : "");
    const outright = !(total >= loan) || !due; // bought outright, so it goes into stock
    let who = c[12], tel = c[13];
    if (!outright && !who) {
      name ??= prompt("Customer name for this sheet (the tab name)")?.trim() || "";
      who = name;
    }
    if (!outright && !tel) {
      phone ??= prompt(`Phone number for ${who}`)?.trim() || "";
      tel = phone;
    }
    if (!outright && (!who || !digits(tel))) return alert("Nothing imported. A name and phone number are needed.");
    const state = outright ? "outright" : COLOUR[c[11].toLowerCase()] || (date(c[9]) ? "stock" : date(c[7]) ? "redeemed" : date(c[8]) ? "extended" : "open");
    const event = (type, amount, d) => ({ type, amount, date: date(d) || today(), by: "CSV import" });
    const x = outright
      ? { manual: true, name: "Shop stock", phone: "-", email: "", address: "", item, loan, interest: 0, start, due: start, status: "stock", payments: [] }
      : { name: who, phone: tel, email: "", address: "", item, loan, interest: total - loan, start,
          due: state === "extended" ? plus28(due) : due,
          status: state === "extended" ? "open" : state,
          payments: state === "redeemed" ? [event("redeem", total, c[7])] : state === "extended" ? [event("extend", total - loan, c[8])]
            : state === "stock" ? [event("stock", 0, c[9])] : [] };
    const old = rows.find(r => r.item === item && r.start === start && (outright ? r.manual : digits(r.phone) === digits(tel)));
    if (!old) add.push(x);
    // Only move open records on, so a finished record is never reopened by an old sheet
    else if (old.status === "open" && (x.status !== "open" || x.due > old.due))
      change.push({ id: old.id, status: x.status, due: x.due, payments: [...old.payments, ...x.payments] });
    else same++;
  }
  const info = `${add.length} new, ${change.length} to update, ${same} already up to date` + (skipped.length ? `, rows not read: ${skipped.join(", ")}` : "");
  if (add.length + change.length > 400) return alert("Import 400 rows or fewer at a time.");
  if (!add.length && !change.length) return alert(`Nothing to import. ${info}.`);
  if (!confirm(`${info}. Import now?`)) return;
  try {
    await runTransaction(db, async tx => {
      const counter = doc(db, "counters", "tickets");
      let no = (await tx.get(counter)).data()?.last || 0;
      add.forEach(x => tx.set(doc(collection(db, "buybacks")), { ...x, no: ++no, created: serverTimestamp() }));
      change.forEach(({ id, ...x }) => tx.update(doc(db, "buybacks", id), x));
      tx.set(counter, { last: no });
    });
  } catch (err) { return alert("Import failed. Nothing was saved. " + (err.code || err.message)); }
  alert(`Imported: ${info}.`);
  try {
    await setDoc(doc(db, "imports", String(Date.now())), { file: file.name, info, csv: text, by: auth.currentUser.email, at: Date.now() });
    listImports();
  } catch { alert("Records imported, but the CSV copy was not saved. Publish the new rule."); }
};

let imports = [];
async function listImports() {
  const box = data.querySelector(".recent");
  try {
    imports = (await getDocs(collection(db, "imports"))).docs.map(d => d.data()).sort((a, b) => b.at - a.at).slice(0, 20);
    box.innerHTML = imports.map((m, i) => `<p><b>${esc(m.file)}</b><br>${new Date(m.at).toLocaleString("en-GB")}, ${esc(m.info)}<br><button data-csv="${i}">Download</button></p>`).join("") || "<p>Nothing imported yet.</p>";
  } catch { box.textContent = "Publish the new rule to see recent imports."; }
}
data.addEventListener("click", e => {
  const m = imports[e.target.dataset.csv];
  if (!m) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([m.csv], { type: "text/csv" }));
  a.download = m.file;
  a.click();
});

onAuthStateChanged(auth, async user => {
  stop?.();
  stopPapers?.();
  stopIds?.();
  ids = {};
  agreements = []; listPapers(); till.close();
  rows = []; owner = false; data.hidden = true; sheet.innerHTML = ""; sheet.classList.remove("show");
  summary();
  if (!user) return;
  const me = await getDoc(doc(db, "staff", user.uid)).catch(() => null);
  if (auth.currentUser !== user) return;
  owner = me?.data()?.role === "owner";
  data.hidden = !owner;
  if (owner) listImports();
  stopIds = onSnapshot(collection(db, "customerids"), s => { ids = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); showId(); decorate(); });
  stopPapers = onSnapshot(collection(db, "agreements"), s => { agreements = s.docs.map(d => ({ id: d.id, ...d.data() })); listPapers(); });
  stop = onSnapshot(collection(db, "buybacks"), s => { rows = s.docs.map(d => ({ id: d.id, ...d.data() })); summary(); decorate(); });
});
