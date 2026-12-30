import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, query, where, setDoc, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const auth = getAuth(getApp()), db = getFirestore(getApp());
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = p => "£" + (p / 100).toFixed(2);
const today = () => new Date().toLocaleDateString("en-CA");
const days = d => Math.round((Date.parse(today()) - Date.parse(d)) / 864e5);
const digits = s => String(s).replace(/\D/g, "");
let rows = [], notes = {}, stops = [];

const panel = (title, html) => {
  const d = document.createElement("details");
  d.className = "panel";
  d.innerHTML = `<summary>${title}</summary>${html}`;
  $("app").append(d);
  return d;
};
const calls = panel("Daily call list", "<div></div>");
const calc = panel("Offer calculator", `<label>It would sell for £ <input type="number" name="sell" min="0"></label>
  <label>Lend this % of that <input type="number" name="pct" value="40" min="1" max="100"></label><p></p><button>Use in Add buyback</button>`);
const cash = panel("Cash up", `<label>Float at opening £ <input type="number" name="float"></label>
  <label>Taken by card today £ <input type="number" name="card" value="0"></label>
  <label>Counted in till £ <input type="number" name="till"></label><p></p>`);
const value = (box, name) => Number(box.querySelector(`[name="${name}"]`).value) || 0;

const offer = () => Math.floor(value(calc, "sell") * value(calc, "pct") / 100);
calc.oninput = () => calc.querySelector("p").textContent = `Offer £${offer()}. They repay £${(offer() * 1.3).toFixed(2)} with 30%.`;
calc.querySelector("button").onclick = () => {
  const add = $("add");
  add.loan.value = offer();
  add.dispatchEvent(new Event("input"));
  add.closest("details").open = true;
  add.scrollIntoView();
};

function totals() {
  const paid = rows.flatMap(r => r.payments).filter(p => p.date === today()).reduce((t, p) => t + p.amount, 0) / 100;
  const lent = rows.filter(r => !r.manual && r.start === today()).reduce((t, r) => t + r.loan, 0) / 100;
  const expected = value(cash, "float") + paid - value(cash, "card") - lent;
  const counted = cash.querySelector('[name="till"]').value;
  cash.querySelector("p").innerHTML = `Should be in till: <b>£${expected.toFixed(2)}</b>` +
    (counted === "" ? "" : `<br>Difference: <b>£${(Number(counted) - expected).toFixed(2)}</b>`);
}
cash.oninput = totals;

function callList() {
  const due = rows.filter(r => r.status === "open" && days(r.due) >= -1).sort((a, b) => a.due.localeCompare(b.due));
  calls.querySelector("summary").textContent = `Daily call list (${due.length})`;
  calls.querySelector("div").innerHTML = due.map(r => {
    return `<p><b>${esc(r.name)}</b>, ${esc(r.item)}, ${days(r.due) > 0 ? days(r.due) + " days overdue" : days(r.due) === 0 ? "due today" : "due tomorrow"}<br>
      <a href="tel:${esc(r.phone)}">Call</a> &nbsp; <a href="${window.waLink(r)}">WhatsApp</a></p>`;
  }).join("") || "<p>Nobody to call.</p>";
}

$("add").querySelector("button.main").textContent = "Sign and print";

// Condition ticks and photo on the Add buyback form
const CHECKS = ["Tested and working", "Charger", "Box", "Cables or remote", "Scratches", "Damage"];
$("add").item.closest("label").insertAdjacentHTML("afterend", `<fieldset><legend>Condition</legend>
  ${CHECKS.map(c => `<label><input type="checkbox" name="cond" value="${c}" style="width:auto;min-height:0"> ${c}</label>`).join("")}
  <label>Condition notes <input name="condNote"></label>
  <label>Photo of item <input type="file" name="photo" accept="image/*"></label></fieldset>`);

const shrink = async file => {
  const img = await createImageBitmap(file), k = Math.min(1, 800 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = img.width * k; c.height = img.height * k;
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.6);
};
document.addEventListener("buyback-created", async e => {
  const f = $("add"), file = f.photo.files[0];
  const condition = [...f.querySelectorAll('[name="cond"]:checked')].map(x => x.value).join(", "), note = f.condNote.value.trim();
  // Add the condition to both printed copies
  const line = `<p>Condition: ${esc(condition || "none ticked")}${note ? ". " + esc(note) : ""}</p>`;
  const second = $("print").querySelector('div[style*="break-before"]');
  if (second) { second.insertAdjacentHTML("beforebegin", line); second.insertAdjacentHTML("beforeend", line); }
  // Ask for the signature, then print both copies with it on
  actions.sign(e.detail, "", (signed, checked) => {
    window.applyAgreement(signed, checked);
    window.printSheet(); // opened by the Save tap
  }).catch(() => alert("Could not open the signature box."));
  try {
    await setDoc(doc(db, "extras", e.detail.id), { condition, note, photo: file ? await shrink(file) : "", by: auth.currentUser.email, at: serverTimestamp() });
  } catch { alert("Buyback saved, but the photo and condition were not."); }
});

const box = document.createElement("dialog");
box.style.cssText = "width:94%;max-width:32rem;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:12px";
document.body.append(box);
const open = html => {
  box.innerHTML = html + `<p><button type="button" data-close>Close</button></p>`;
  box.querySelector("[data-close]").onclick = () => box.close();
  box.showModal();
};

const actions = {
  async photo(r) {
    const x = (await getDoc(doc(db, "extras", r.id))).data?.();
    // Photos added later are saved as their own records, so earlier ones are never replaced
    const later = (await getDocs(query(collection(db, "extras"), where("of", "==", r.id)))).docs.map(d => d.data())
      .sort((a, b) => (a.at?.seconds || 0) - (b.at?.seconds || 0));
    const images = [x?.photo, ...later.map(p => p.photo)].filter(Boolean);
    open(`<h3>Photo and condition, ${esc(r.no ? "CB#" + r.no : r.id.slice(0, 6))}</h3><p>${esc(r.item)}</p>
      <p>${esc(x?.condition || "No condition recorded")}<br>${esc(x?.note)}</p>
      ${images.map(src => `<img src="${esc(src)}" alt="Item" style="width:100%;margin-bottom:.5rem;border-radius:8px">`).join("") || "<p>No photos yet.</p>"}
      <label>Add photo (camera or library) <input type="file" data-add accept="image/*"></label>`);
    box.querySelector("[data-add]").onchange = async e => {
      const file = e.target.files[0];
      if (!file) return;
      e.target.disabled = true;
      try {
        await setDoc(doc(db, "extras", `${r.id}_${Date.now()}`), { of: r.id, photo: await shrink(file), by: auth.currentUser.email, at: serverTimestamp() });
        box.close();
        await actions.photo(r);
      } catch (err) { e.target.disabled = false; alert("Photo not saved: " + (err.code || err.message)); }
    };
  },
  async sign(r, k, done) {
    const item = doc(db, "signatures", r.id);
    const old = (await getDoc(item)).data?.();
    if (old?.image) {
      // Signed copy goes in the print preview, which has Print and Close buttons
      const sheet = $("print"), when = old.at?.toDate?.().toLocaleString("en-GB") || "";
      sheet.innerHTML = `<nav><button data-print>Print</button> <button data-shut>Close</button></nav>
        <h2>Cash Buys</h2><p>36 King Street, Bridlington YO15 2DQ, 07380 721938</p>
        <h3>Signed agreement ${esc(r.no ? "CB#" + r.no : r.id.slice(0, 6))}</h3><p>${esc(old.terms)}</p>
        <p>Customer signature:</p><img src="${esc(old.image)}" alt="Signature" style="width:80mm;max-width:100%;border-bottom:1px solid #000">
        ${old.staffImage ? `<p>Staff signature:</p><img src="${esc(old.staffImage)}" alt="Staff signature" style="width:80mm;max-width:100%;border-bottom:1px solid #000">` : ""}<p>Signed ${esc(when)}. Witnessed by ${esc(old.staffName || old.by)}</p>`;
      sheet.classList.add("show");
      return;
    }
    const terms = `${r.name}, ${r.item}. Sale amount ${money(r.loan)}. Buy back fee ${money(r.loan + r.interest)} by ${r.due.split("-").reverse().join("/")}. ${window.buyBack}`;
    const canvas = who => `<p><b>${who} signature</b> <button type="button" data-clear="${who}">Clear</button></p>
      <canvas data-who="${who}" width="600" height="220" style="width:100%;background:#fff;border-radius:8px;touch-action:none"></canvas>`;
    open(`<p>${esc(terms)}</p>${canvas("Customer")}${canvas("Staff")}
      <p><button type="button" class="main" data-save>Save signatures</button></p>`);
    const drawn = {};
    let me, checked;
    getDoc(doc(db, "staff", auth.currentUser.uid)).then(d => me = d.data()).catch(() => {});
    getDoc(doc(db, "customerids", digits(r.phone))).then(d => checked = d.data()).catch(() => {});
    for (const c of box.querySelectorAll("canvas")) {
      const g = c.getContext("2d"), who = c.dataset.who;
      let down = false;
      const at = e => { const b = c.getBoundingClientRect(); return [(e.clientX - b.left) * 600 / b.width, (e.clientY - b.top) * 220 / b.height]; };
      c.onpointerdown = e => { down = true; g.lineWidth = 3; g.beginPath(); g.moveTo(...at(e)); };
      c.onpointermove = e => { if (down) { g.lineTo(...at(e)); g.stroke(); drawn[who] = true; } };
      c.onpointerup = c.onpointercancel = () => down = false;
      box.querySelector(`[data-clear="${who}"]`).onclick = () => { g.clearRect(0, 0, 600, 220); drawn[who] = false; };
    }
    box.querySelector("[data-save]").onclick = async () => {
      if (!drawn.Customer || !drawn.Staff) return alert("Both the customer and staff need to sign.");
      const image = who => box.querySelector(`canvas[data-who="${who}"]`).toDataURL();
      const signed = { terms, image: image("Customer"), staffImage: image("Staff"), staffName: me?.name || auth.currentUser.email, by: auth.currentUser.email };
      box.close();
      done?.(signed, checked); // print first: no waiting between the tap and printing
      try {
        await setDoc(item, { ...signed, at: serverTimestamp() });
        if (!done) alert("Signatures saved.");
      } catch (err) { alert("Signature not saved, please sign again: " + (err.code || err.message)); }
    };
  },
  async note(r, phone) {
    open(`<h3>Customer note</h3><p>Keep it factual. The customer can ask to see it.</p>
      <textarea rows="4" style="width:100%">${esc(notes[phone])}</textarea><p><button type="button" class="main" data-save>Save note</button></p>`);
    box.querySelector("[data-save]").onclick = async () => {
      try {
        await setDoc(doc(db, "notes", phone), { text: box.querySelector("textarea").value.trim(), by: auth.currentUser.email, at: serverTimestamp() });
        box.close();
      } catch { alert("Not saved. Check the rules are published."); }
    };
  }
};

function decorate() {
  for (const li of $("list").children) {
    li.querySelectorAll(".plus").forEach(x => x.remove());
    const head = li.querySelector("[data-new]");
    if (head) {
      const k = head.dataset.new;
      li.querySelector("nav")?.insertAdjacentHTML("beforebegin", `<div class="plus">${notes[k] ? `<p>Note: ${esc(notes[k])}</p>` : ""}<button data-p="note" data-k="${esc(k)}">Customer note</button></div>`);
    }
    const r = rows.find(x => x.id === li.dataset.id);
    if (!r) continue;
    let html = "";
    if (r.status === "stock") {
      const n = days(r.payments.findLast(p => p.type === "stock")?.date || r.start);
      html += `<p${n > 60 ? ' style="color:var(--soon)"' : ""}>In stock ${n} days${n > 60 ? ". Consider a price cut." : ""}</p>`;
    }
    if (!r.manual) html += `<button data-p="photo" data-k="${r.id}">Photo and condition</button>` +
      (r.status === "open" ? `<button data-p="sign" data-k="${r.id}">Signature</button>` : "");
    li.insertAdjacentHTML("beforeend", `<div class="plus">${html}</div>`);
  }
}
new MutationObserver(decorate).observe($("list"), { childList: true });
$("list").addEventListener("click", async e => {
  const { p, k } = e.target.dataset;
  if (p) try { await actions[p](rows.find(x => x.id === k), k); } catch { alert("Could not open. Check the rules are published."); }
});

onAuthStateChanged(auth, user => {
  stops.forEach(s => s());
  stops = []; rows = []; notes = {}; box.close();
  callList(); totals();
  if (!user) return;
  stops.push(onSnapshot(collection(db, "buybacks"), s => { rows = s.docs.map(d => ({ id: d.id, ...d.data() })); callList(); totals(); decorate(); }));
  stops.push(onSnapshot(collection(db, "notes"), s => { notes = Object.fromEntries(s.docs.map(d => [d.id, d.data().text])); decorate(); }));
});
