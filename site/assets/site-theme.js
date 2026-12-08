/* This site's own light/dark switch, shared by index.html and search.html. Each page sets
   data-theme before first paint with its own tiny inline snippet; this script runs after
   govbot-shell.js, which would otherwise set Govbot's own (light) theme. */
(function () {
  var KEY = "site-theme", root = document.documentElement, btn = document.querySelector("[data-site-theme]");
  var cur = "dark";
  try { if (localStorage.getItem(KEY) === "light") cur = "light"; localStorage.removeItem("govbot-theme"); } catch (e) {}
  function apply() {
    root.setAttribute("data-theme", cur);
    if (!btn) return;
    var dark = cur === "dark";
    btn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
    btn.title = dark ? "Light theme" : "Dark theme";
    btn.querySelector('[data-icon="sun"]').style.display = dark ? "" : "none";
    btn.querySelector('[data-icon="moon"]').style.display = dark ? "none" : "";
  }
  apply();
  if (btn) btn.addEventListener("click", function () {
    cur = cur === "dark" ? "light" : "dark";
    try { localStorage.setItem(KEY, cur); } catch (e) {}
    apply();
  });
})();
