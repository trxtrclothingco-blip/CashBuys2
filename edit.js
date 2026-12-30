import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, runTransaction, writeBatch, serverTimestamp, query, orderBy } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const auth = getAuth(getApp()), db = getFirestore(getApp());
const list = document.getElementById("list");
const FIELDS = { name: "Name", phone: "Phone", email: "Email", address: "Address", item: "Item", loan: "Loan £", interest: "Interest £", start: "Date taken", due: "Due date", location: "Storage location", status: "Status" };
const MONEY = ["loan", "interest"];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const show = (k, v) => MONEY.includes(k) ? "£" + (v / 100).toFixed(2) : v || "(blank)";
let me = null;

const box = document.createElement("dialog");
box.style.cssText = "width:94%;max-width:32rem;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)";
document.body.append(box);
const open = html => {
  box.innerHTML = html + `<button type="button" data-close>Close</button>`;
  box.querySelector("[data-close]").onclick = () => box.close();
  box.showModal();
};

function decorate() {
  if (!me) return;
  for (const li of list.children) {
    const add = li.querySelector("[data-new]");
    if (add && me.role === "owner" && !li.querySelector("[data-editcust]"))
      add.insertAdjacentHTML("afterend", `<button data-editcust="${esc(add.dataset.new)}">Edit details</button>`);
    const id = li.dataset.id;
    if (!id || li.querySelector("[data-history]")) continue;
    li.insertAdjacentHTML("beforeend",
      (me.role === "owner" ? `<button data-edit="${id}">Edit</button>` : "") +
      `<button data-history="${id}">History</button>`);
  }
}
new MutationObserver(decorate).observe(list, { childList: true });

onAuthStateChanged(auth, async user => {
  me = null;
  box.close();
  if (!user) return;
  const s = await getDoc(doc(db, "staff", user.uid)).catch(() => null);
  me = s?.data() || null;
  decorate();
});

const find = async ticket => (await getDocs(collection(db, "buybacks"))).docs.find(d => d.id.startsWith(ticket));

async function edit(ticket) {
  const found = await find(ticket);
  const old = found.data();
  const input = k => k === "status"
    ? `<select name="status">${["open", "redeemed", "stock", "sold"].map(s => `<option ${s === old.status ? "selected" : ""}>${s}</option>`).join("")}</select>`
    : `<input name="${k}" type="${MONEY.includes(k) ? "number" : k === "start" || k === "due" ? "date" : "text"}" step="0.01" min="0"
        value="${esc(MONEY.includes(k) ? (old[k] / 100).toFixed(2) : old[k])}" ${["email", "address", "location"].includes(k) ? "" : "required"}>`;
  const last = old.payments.at(-1);
  open(`<form><h3>Edit buyback ${old.no ? "CB#" + old.no : ticket.slice(0, 6)}</h3>
    ${Object.keys(FIELDS).map(k => `<label>${FIELDS[k]} ${input(k)}</label>`).join("")}
    ${last ? `<label><input type="checkbox" name="undo" style="width:auto"> Remove last payment (${esc(last.type)}, ${show("loan", last.amount)}, ${esc(last.date)})</label>` : ""}
    <label>Reason for change <input name="reason" required></label>
    <button class="main">Save changes</button></form>`);

  box.querySelector("form").onsubmit = async e => {
    e.preventDefault();
    const f = e.target.elements;
    const changes = {};
    for (const k of Object.keys(FIELDS)) {
      const v = MONEY.includes(k) ? Math.round(f.namedItem(k).value * 100) : f.namedItem(k).value.trim();
      if (v !== (old[k] ?? "")) changes[k] = v;
    }
    if (f.namedItem("undo")?.checked) changes.payments = old.payments.slice(0, -1);
    if (!Object.keys(changes).length) return alert("Nothing has changed.");
    const ref = doc(db, "buybacks", found.id);
    const log = doc(collection(ref, "history"));
    try {
      await runTransaction(db, async t => {
        const before = (await t.get(ref)).data();
        const same = [...Object.keys(FIELDS), "payments"].every(k => JSON.stringify(before[k]) === JSON.stringify(old[k]));
        if (!same) throw new Error("changed");
        const after = { ...before, ...changes, lastEdit: log.id };
        t.update(ref, { ...changes, lastEdit: log.id });
        t.set(log, { before, after, by: auth.currentUser.uid, byName: me.name || auth.currentUser.email, reason: f.namedItem("reason").value.trim(), at: serverTimestamp() });
      });
      box.close();
    } catch (err) { alert("Not saved: " + (err.code || err.message)); }
  };
}

async function history(ticket) {
  const found = await find(ticket);
  const logs = await getDocs(query(collection(found.ref, "history"), orderBy("at", "desc")));
  const what = { extend: "Extended", redeem: "Redeemed", stock: "Sent to stock", sell: "Sold", removed: "Removed from stock list" };
  const paid = [...found.data().payments].reverse().map(p => `<p><b>${what[p.type] || esc(p.type)}</b> ${show("loan", p.amount || 0)}<br>
    ${p.at ? new Date(p.at).toLocaleString("en-GB") : esc(p.date.split("-").reverse().join("/"))}${p.by ? ", " + esc(p.by) : ""}</p>`).join("");
  open(`<h3>History for ${found.data().no ? "CB#" + found.data().no : ticket.slice(0, 6)}</h3><h4>Payments and actions</h4>${paid || "<p>None yet.</p>"}<h4>Edits</h4>` + (logs.docs.map(d => {
    const h = d.data();
    const lines = Object.keys(FIELDS)
      .filter(k => (h.before[k] ?? "") !== (h.after[k] ?? ""))
      .map(k => `<li>${FIELDS[k]}: ${esc(show(k, h.before[k]))} changed to ${esc(show(k, h.after[k]))}</li>`);
    if (h.before.price !== h.after.price)
      lines.push(`<li>Asking price: ${h.before.price ? show("loan", h.before.price) : "(none)"} changed to ${show("loan", h.after.price)}</li>`);
    const gone = h.before.payments.length - h.after.payments.length;
    if (gone) {
      const p = h.before.payments.at(-1);
      lines.push(`<li>Removed payment: ${esc(p.type)}, ${show("loan", p.amount)}, ${esc(p.date)}</li>`);
    }
    return `<p><b>${esc(h.byName)}</b>, ${h.at.toDate().toLocaleString("en-GB")}<br>Reason: ${esc(h.reason)}</p><ul>${lines.join("")}</ul>`;
  }).join("") || "<p>No edits yet.</p>"));
}

// Change a customer's address and email on all of their records
async function editCustomer(k) {
  const mine = (await getDocs(collection(db, "buybacks"))).docs
    .filter(d => !d.data().manual && d.data().phone.replace(/\D/g, "") === k);
  const c = mine[0].data();
  open(`<form><h3>Edit ${esc(c.name)}</h3>
    <label>Name <input name="name" required value="${esc(c.name)}"></label>
    <label>Phone <input name="phone" type="tel" required value="${esc(c.phone)}"></label>
    <label>Address <input name="address" value="${esc(c.address)}"></label>
    <label>Email <input name="email" type="email" value="${esc(c.email)}"></label>
    <button class="main">Save details</button></form>`);
  box.querySelector("form").onsubmit = async e => {
    e.preventDefault();
    const f = e.target.elements;
    const changes = { name: f.namedItem("name").value.trim(), phone: f.phone.value.trim(), address: f.address.value.trim(), email: f.email.value.trim() };
    const next = changes.phone.replace(/\D/g, "");
    if (!changes.name || !next) return alert("A name and phone number are needed.");
    if (next !== k) {
      const clash = (await getDocs(collection(db, "buybacks"))).docs.find(d => !d.data().manual && d.data().phone.replace(/\D/g, "") === next);
      if (clash && !confirm(`That number belongs to ${clash.data().name}. Merge the two customers?`)) return;
    }
    const batch = writeBatch(db);
    for (const d of mine) {
      const before = d.data(), log = doc(collection(d.ref, "history"));
      batch.update(d.ref, { ...changes, lastEdit: log.id });
      batch.set(log, { before, after: { ...before, ...changes, lastEdit: log.id }, by: auth.currentUser.uid,
        byName: me.name || auth.currentUser.email, reason: "Customer details updated", at: serverTimestamp() });
    }
    try { await batch.commit(); }
    catch (err) { return alert("Not saved: " + (err.code || err.message)); }
    box.close();
    if (next === k) return;
    // Notes and ID are filed under the phone number, so copy them to the new one
    for (const kind of ["notes", "customerids"]) {
      try {
        const old = await getDoc(doc(db, kind, k));
        if (old.data?.() && !(await getDoc(doc(db, kind, next))).data?.()) await setDoc(doc(db, kind, next), old.data());
      } catch { alert("Details saved, but check this customer's note and ID record."); }
    }
    sessionStorage.setItem("cust", next);
    location.reload();
  };
}

list.addEventListener("click", e => {
  if (e.target.dataset.editcust !== undefined) editCustomer(e.target.dataset.editcust).catch(() => alert("Could not open the customer."));
  const { edit: a, history: h } = e.target.dataset;
  if (a) edit(a).catch(() => alert("Could not open the record."));
  if (h) history(h).catch(() => alert("Could not load history. Check the rules."));
});
