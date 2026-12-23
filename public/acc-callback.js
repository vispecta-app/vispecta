// Autodesk sign-in comes back here (#42): hand the code (or error) to the Vispecta tab and close.
// The code is useless without the PKCE verifier, which only the Vispecta tab holds.
(function () {
  var q = new URLSearchParams(location.search);
  var msg = { code: q.get('code'), state: q.get('state'), error: q.get('error'), error_description: q.get('error_description') };
  new BroadcastChannel('vispecta-acc').postMessage(msg);
  history.replaceState(null, '', location.pathname);
  setTimeout(function () { window.close(); }, 300);
})();
