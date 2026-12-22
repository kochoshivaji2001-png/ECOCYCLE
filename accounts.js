"use strict";

// Local demonstration only. Every alias uses the same public practice password.
const DemoAccounts = (() => {
  const prefix = "ecocycle.accounts.v1.";
  const sessionKey = "ecocycle.login.v1";
  const roles = {
    citizen: "Citizen",
    collector: "Waste Collector",
    facility: "Recycling Facility",
    administrator: "Administrator"
  };
  function emailFor(identifier) {
    const value = identifier.trim().toLowerCase();
    return value.includes("@") ? value : value + "@example.test";
  }
  function find(identifier) {
    const email = emailFor(identifier);
    const raw = localStorage.getItem(prefix + email);
    if (!raw) return null;
    try {
      const profile = JSON.parse(raw);
      if (profile?.email === email && Object.hasOwn(roles, profile.role)) return profile;
    } catch { /* An unreadable profile cannot start a session. */ }
    return null;
  }
  function current() {
    try {
      const email = sessionStorage.getItem(sessionKey) || localStorage.getItem(sessionKey);
      return email ? find(email) : null;
    } catch {
      return null;
    }
  }
  function collectors() {
    try {
      return Object.keys(localStorage).filter(key => key.startsWith(prefix))
        .map(key => find(key.slice(prefix.length))).filter(profile => profile?.role === "collector");
    } catch {
      return [];
    }
  }
  function register(email, role) {
    if (!/^[a-z0-9][a-z0-9._-]{0,47}@example\.test$/.test(email) || !Object.hasOwn(roles, role)) {
      throw new Error("Choose a role and an @example.test alias using letters, numbers, dots, underscores, or hyphens.");
    }
    if (find(email)) throw new Error("This demo email is already registered. Log in or choose another alias.");
    localStorage.setItem(prefix + email, JSON.stringify({ email, role }));
  }
  function login(identifier, password, remember) {
    const profile = find(identifier);
    if (!profile || password !== "EcoDemo!24") throw new Error("The demo alias or password is incorrect.");
    const target = remember ? localStorage : sessionStorage;
    const other = remember ? sessionStorage : localStorage;
    target.setItem(sessionKey, profile.email);
    other.removeItem(sessionKey);
    return profile;
  }
  function logout() {
    sessionStorage.removeItem(sessionKey);
    localStorage.removeItem(sessionKey);
  }
  return { roles, find, current, collectors, register, login, logout, prefix, sessionKey };
})();

if (document.body.classList.contains("account-page")) {
  const get = id => document.getElementById(id);
  const feedback = get("auth-feedback");
  const panels = ["login", "register", "forgot"];
  const inputValue = id => get(id).value.trim();
  let registrationMessage = "";

  function message(text, type) {
    feedback.textContent = text;
    feedback.dataset.type = type;
    if (text) feedback.focus({ preventScroll: false });
  }
  function showPanel() {
    const hash = location.hash.slice(1);
    const panel = panels.includes(hash) ? hash : "login";
    panels.forEach(id => { get(id).hidden = id !== panel; });
    document.title = get(panel + "-heading").textContent + " · ECOCYCLE";
    get(panel + "-heading").tabIndex = -1;
    get(panel + "-heading").focus({ preventScroll: true });
    window.scrollTo(0, 0);
    for (const toggle of document.querySelectorAll("[data-reveal]")) {
      const input = get(toggle.dataset.reveal);
      input.value = "";
      setReveal(toggle, false);
    }
    message(hash === "signed-out" ? "You have logged out of this demo." : panel === "login" ? registrationMessage : "", "success");
    registrationMessage = "";
  }
  function setReveal(toggle, visible) {
    const input = get(toggle.dataset.reveal);
    input.type = visible ? "text" : "password";
    toggle.textContent = visible ? "Hide" : "Show";
    toggle.setAttribute("aria-pressed", String(visible));
    toggle.setAttribute("aria-label", toggle.textContent + " " + input.labels[0].textContent.toLowerCase());
  }
  for (const toggle of document.querySelectorAll("[data-reveal]")) {
    toggle.addEventListener("click", () => setReveal(toggle, get(toggle.dataset.reveal).type === "password"));
  }
  for (const [value, label] of Object.entries(DemoAccounts.roles)) {
    get("register-role").add(new Option(label, value));
  }
  // Keep storage failures on the form so the visitor can retry.
  function onSubmit(id, handle) {
    get(id).addEventListener("submit", event => {
      event.preventDefault();
      try {
        handle();
      } catch (error) {
        message(error instanceof DOMException ? "Browser storage is unavailable. Allow site storage or free some space, then retry." : error.message, "error");
      }
    });
  }
  onSubmit("register-form", () => {
    if (get("register-password").value !== "EcoDemo!24") throw new Error("Use the demo password EcoDemo!24.");
    if (get("confirm-password").value !== get("register-password").value) throw new Error("The password confirmation must match.");
    const email = inputValue("register-email").toLowerCase();
    DemoAccounts.register(email, get("register-role").value);
    get("register-form").reset();
    get("login-id").value = email;
    registrationMessage = "Demo account created. Log in to open your workspace.";
    location.hash = "login";
  });
  onSubmit("login-form", () => {
    const profile = DemoAccounts.login(inputValue("login-id"), get("login-password").value, get("remember").checked);
    location.assign("index.html#workspace-" + profile.role);
  });
  onSubmit("forgot-form", () => {
    const profile = DemoAccounts.find(inputValue("forgot-id"));
    if (!profile) throw new Error("No registered demo account matches that alias on this device.");
    get("login-id").value = profile.email;
    message("Account found. Log in with " + profile.email + " and the shared demo password EcoDemo!24.", "success");
  });
  window.addEventListener("hashchange", showPanel);
  showPanel();
}
