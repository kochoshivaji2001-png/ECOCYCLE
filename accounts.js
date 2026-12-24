"use strict";

// Public practice credentials for the local frontend demonstration.
const DemoAccounts = (() => {
  const prefix = "ecocycle.accounts.v1.";
  const sessionKey = "ecocycle.login.v1";
  const tabPrefix = sessionKey + ".tab.";
  const starter = { email: "gill@example.test", name: "GILL", role: "citizen" };
  const sharedPassword = "EcoDemo!24";
  function demoPassword(email) {
    return email === starter.email ? "SHIVA" : sharedPassword;
  }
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
    if (raw === null) return email === starter.email ? { ...starter } : null;
    try {
      const profile = JSON.parse(raw);
      if (profile?.email === email && typeof profile.role === "string" && Object.hasOwn(roles, profile.role)) return profile;
    } catch { /* An unreadable profile cannot start a session. */ }
    return null;
  }
  function current() {
    try {
      // Migrate an open tab from the older login implementation on its first visit.
      const legacy = sessionStorage.getItem(sessionKey);
      if (legacy) {
        saveTabLogin(legacy);
        sessionStorage.removeItem(sessionKey);
      }
      const tabEmail = window.name.startsWith(tabPrefix) && localStorage.getItem(window.name);
      const email = tabEmail || localStorage.getItem(sessionKey);
      return email ? find(email) : null;
    } catch {
      return null;
    }
  }
  function saveTabLogin(email) {
    // Only a tab identifier travels between pages. The account reference lives in LocalStorage.
    const tab = window.name.startsWith(tabPrefix) ? window.name :
      tabPrefix + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, "0")).join("");
    localStorage.setItem(tab, email);
    window.name = tab;
  }
  function clearTabLogin() {
    if (window.name.startsWith(tabPrefix)) {
      localStorage.removeItem(window.name);
      window.name = "";
    }
    sessionStorage.removeItem(sessionKey);
  }
  function profiles() {
    try {
      return Object.keys(localStorage).filter(key => key.startsWith(prefix))
        .map(key => find(key.slice(prefix.length))).filter(Boolean)
        .sort((a, b) => a.email.localeCompare(b.email));
    } catch {
      return [];
    }
  }
  function collectors() {
    return profiles().filter(profile => profile.role === "collector");
  }
  function displayName(profile) {
    return (typeof profile.name === "string" && profile.name.trim()) || profile.email.split("@")[0];
  }
  function setRole(email, role) {
    if (current()?.role !== "administrator") throw new Error("Sign in as a demo administrator to change roles.");
    const profile = find(email);
    if (!profile || !Object.hasOwn(roles, role)) throw new Error("Choose a registered account and a listed role.");
    localStorage.setItem(prefix + email, JSON.stringify({ ...profile, role }));
  }
  function register(email, role, name = "") {
    if (!/^[a-z0-9][a-z0-9._-]{0,47}@example\.test$/.test(email) || !Object.hasOwn(roles, role)) {
      throw new Error("Choose a role and an @example.test alias using letters, numbers, dots, underscores, or hyphens.");
    }
    if (email === starter.email || localStorage.getItem(prefix + email) !== null) {
      throw new Error("This demo email already has a saved account. Log in or choose another alias.");
    }
    localStorage.setItem(prefix + email, JSON.stringify({ email, role, name: name.trim().slice(0, 80) }));
  }
  function login(identifier, password, remember, selectedRole = "") {
    const profile = find(identifier);
    if (!profile || password !== demoPassword(profile.email)) throw new Error("The demo alias or password is incorrect.");
    if (selectedRole && selectedRole !== profile.role) {
      throw new Error("This account uses the " + roles[profile.role] + " dashboard. Choose that role to log in.");
    }
    if (profile.email === starter.email && localStorage.getItem(prefix + starter.email) === null) {
      localStorage.setItem(prefix + starter.email, JSON.stringify(profile));
    }
    if (remember) {
      localStorage.setItem(sessionKey, profile.email);
      clearTabLogin();
    } else {
      saveTabLogin(profile.email);
      sessionStorage.removeItem(sessionKey);
      localStorage.removeItem(sessionKey);
    }
    return profile;
  }
  function logout() {
    clearTabLogin();
    localStorage.removeItem(sessionKey);
  }
  return { roles, find, current, profiles, collectors, displayName, setRole, register, login, logout, prefix, sessionKey,
    sharedPassword, demoPassword };
})();

if (document.body.classList.contains("account-page")) {
  const get = id => document.getElementById(id);
  const feedback = get("auth-feedback");
  const panels = ["login", "register", "forgot"];
  const inputValue = id => get(id).value.trim();
  let registrationMessage = "";
  let nextLoginEmail = "";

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
    if (panel === "login") {
      if (nextLoginEmail) {
        get("login-id").value = nextLoginEmail;
        get("login-password").value = DemoAccounts.demoPassword(nextLoginEmail);
        nextLoginEmail = "";
      } else {
        fillDemoCredentials();
      }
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
    get(id).querySelector('button[type="submit"]').disabled = false;
  }
  onSubmit("register-form", () => {
    if (get("register-password").value !== DemoAccounts.sharedPassword) throw new Error("Use the demo password " + DemoAccounts.sharedPassword + ".");
    if (get("confirm-password").value !== get("register-password").value) throw new Error("The password confirmation must match.");
    const email = inputValue("register-email").toLowerCase();
    DemoAccounts.register(email, get("register-role").value, inputValue("full-name"));
    get("login-role").value = get("register-role").value;
    get("register-form").reset();
    nextLoginEmail = email;
    registrationMessage = "Demo account created. Log in to open your workspace.";
    location.hash = "login";
  });
  function openWorkspace(role) {
    const profile = DemoAccounts.login(inputValue("login-id"), get("login-password").value, get("remember").checked, role);
    location.assign("index.html#workspace-" + profile.role);
  }
  onSubmit("login-form", () => openWorkspace(get("login-role").value));
  function fillDemoCredentials() {
    const selectedRole = get("login-role").value || "citizen";
    const email = selectedRole === "citizen" ? "gill@example.test" : "demo-" + selectedRole + "@example.test";
    if (selectedRole !== "citizen" && !DemoAccounts.find(email)) {
      DemoAccounts.register(email, selectedRole, "Demo " + DemoAccounts.roles[selectedRole]);
    }
    get("login-id").value = email;
    get("login-password").value = DemoAccounts.demoPassword(email);
    return selectedRole;
  }
  get("login-role")?.addEventListener("change", fillDemoCredentials);
  get("auto-login-btn")?.addEventListener("click", () => {
    try {
      const selectedRole = fillDemoCredentials();
      get("remember").checked = true;
      openWorkspace(selectedRole);
    } catch (error) {
      message(error instanceof DOMException ? "Browser storage is unavailable." : error.message, "error");
    }
  });
  onSubmit("forgot-form", () => {
    const profile = DemoAccounts.find(inputValue("forgot-id"));
    if (!profile) throw new Error("No registered demo account matches that alias on this device.");
    nextLoginEmail = profile.email;
    get("login-role").value = profile.role;
    message("Log in with " + profile.email + " and the demo password " + DemoAccounts.demoPassword(profile.email) + ".", "success");
  });
  window.addEventListener("hashchange", showPanel);
  showPanel();
}
