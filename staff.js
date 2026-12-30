import { initializeApp, getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, initializeAuth, inMemoryPersistence, createUserWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, getDocs, collection, updateDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const auth = getAuth(getApp()), db = getFirestore(getApp());
// A second connection, so creating a login doesn't sign the owner out
const maker = initializeAuth(initializeApp(firebaseConfig, "staffMaker"), { persistence: inMemoryPersistence });

const panel = document.createElement("details");
panel.className = "panel";
panel.hidden = true;
panel.innerHTML = `<summary>Staff</summary>
  <h3>Current staff</h3><div class="people"></div>
  <h3>Add staff</h3>
  <form>
    <label>Name <input name="who" required></label>
    <label>Email <input name="email" type="email" required></label>
    <label>Phone <input name="phone" type="tel"></label>
    <label>Address <input name="address"></label>
    <label>Temporary password <input name="password" type="password" minlength="8" required></label>
    <button class="main">Create staff login</button>
  </form>`;
document.getElementById("app").append(panel);

// Current staff list with edit and remove
const people = panel.querySelector(".people");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
let staff = [];
async function load() {
  try {
    staff = (await getDocs(collection(db, "staff"))).docs.map(d => ({ id: d.id, ...d.data() }));
    people.innerHTML = staff.map(s => `<p style="border:1px solid var(--line);border-radius:10px;padding:.6rem">
      <b>${esc(s.name || "No name")}</b> (${esc(s.role || "staff")})<br>${esc(s.email || "")}<br>${esc(s.phone || "No phone")}<br>${esc(s.address || "No address")}<br>
      ${s.id === auth.currentUser.uid ? "This is you" : `<button data-change="${s.id}">Edit</button> <button data-remove="${s.id}">Remove</button>`}</p>`).join("");
  } catch { people.textContent = "Could not load staff. Publish the latest rules."; }
}
people.onclick = async e => {
  const { change, remove } = e.target.dataset;
  const s = staff.find(x => x.id === (change || remove));
  if (!s) return;
  try {
    if (remove) {
      if (!confirm(`Remove ${s.name || "this person"}? They lose access straight away.`)) return;
      await deleteDoc(doc(db, "staff", s.id));
    } else return editStaff(s);
    load();
  } catch { alert("Not saved. Check the rules are published."); }
};

const editor = document.createElement("dialog");
editor.style.cssText = "width:94%;max-width:28rem;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:12px";
document.body.append(editor);
function editStaff(s) {
  const field = (label, name, type) => `<label>${label} <input name="${name}" type="${type}" value="${esc(s[name])}"></label>`;
  editor.innerHTML = `<form><h3>Edit staff</h3>${field("Name", "name", "text")}
    <label>Role <select name="role"><option>staff</option><option ${s.role === "owner" ? "selected" : ""}>owner</option></select></label>
    ${field("Contact email", "email", "email")}${field("Phone", "phone", "tel")}${field("Address", "address", "text")}
    <p>Changing the email here does not change the sign-in email.</p>
    <button class="main">Save</button> <button type="button">Cancel</button></form>`;
  const form = editor.querySelector("form");
  form.querySelector('[type="button"]').onclick = () => editor.close();
  form.onsubmit = async e => {
    e.preventDefault();
    const d = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, v.trim()]));
    if (!d.name) return alert("Enter a name.");
    try { await updateDoc(doc(db, "staff", s.id), d); editor.close(); load(); }
    catch { alert("Not saved. Check the rules are published."); }
  };
  editor.showModal();
}

onAuthStateChanged(auth, async user => {
  panel.hidden = true;
  if (!user) return;
  const me = await getDoc(doc(db, "staff", user.uid)).catch(() => null);
  panel.hidden = !(auth.currentUser === user && me?.data()?.role === "owner");
  if (panel.hidden) people.innerHTML = ""; else load();
});

panel.querySelector("form").onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  let cred;
  try {
    cred = await createUserWithEmailAndPassword(maker, f.email.value, f.password.value);
    await setDoc(doc(db, "staff", cred.user.uid), { name: f.who.value.trim(), email: cred.user.email, phone: f.phone.value.trim(), address: f.address.value.trim(), role: "staff" });
    alert("Staff login created.");
    f.reset();
    load();
  } catch (err) {
    if (cred) await cred.user.delete().catch(() => {});
    alert(err.code === "auth/email-already-in-use" ? "That email already has a login." : "Could not add staff. Check the rules are published.");
  }
  await signOut(maker);
};
