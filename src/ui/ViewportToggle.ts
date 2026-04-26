/**
 * Dev-only viewport toggle for responsive QA. When activated, the desktop
 * `#app` is hidden and an `<iframe>` clone of the same page is mounted at
 * iPhone-SE dimensions (375×667). Crucially the iframe creates a *real*
 * sub-viewport with its own `window.innerWidth` and matchMedia context,
 * so all `@media (max-width: 767px)` rules trigger correctly inside —
 * which is exactly what we need to validate true responsive behaviour.
 *
 * To stop infinite recursion (iframe loads same URL → its own toggle
 * would create another iframe → ad nauseam), we tag the iframe URL with
 * `?vt=1` and `main.ts` skips `mountViewportToggle()` when that flag is
 * present.
 *
 * Mount once at boot from `main.ts`, gated behind `import.meta.env.DEV`
 * AND the absence of the `vt` URL flag.
 */

const BODY_CLASS = "is-mobile-preview";
const IFRAME_ID = "viewport-iframe";

let iframeEl: HTMLIFrameElement | null = null;

export function mountViewportToggle(): void {
  // Idempotent: defensive against HMR double-mount.
  if (document.getElementById("viewport-toggle")) return;

  const btn = document.createElement("button");
  btn.id = "viewport-toggle";
  btn.type = "button";
  btn.setAttribute("aria-label", "Toggle mobile viewport preview");
  btn.title = "Toggle mobile preview (iPhone SE 375×667)";
  render(btn, false);

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const enable = !document.body.classList.contains(BODY_CLASS);
    if (enable) showMobile();
    else hideMobile();
    render(btn, enable);
  });

  document.body.appendChild(btn);
}

function showMobile(): void {
  document.body.classList.add(BODY_CLASS);
  if (iframeEl) return;

  // Build the iframe URL by appending `?vt=1` to the current location so
  // the embedded copy of the app knows it's running inside the preview
  // and skips re-mounting its own toggle.
  const url = new URL(window.location.href);
  url.searchParams.set("vt", "1");

  const iframe = document.createElement("iframe");
  iframe.id = IFRAME_ID;
  iframe.src = url.toString();
  // No sandbox attribute → the iframe shares the same origin as the parent
  // (it's the same dev server) and needs full script + form + storage
  // privileges so the game can read localStorage, run audio, etc. Adding
  // `sandbox` would restrict those by default and break the embedded app.
  iframe.setAttribute("title", "Mobile preview (iPhone SE)");
  document.body.appendChild(iframe);
  iframeEl = iframe;
}

function hideMobile(): void {
  document.body.classList.remove(BODY_CLASS);
  if (iframeEl) {
    iframeEl.remove();
    iframeEl = null;
  }
}

function render(btn: HTMLButtonElement, isMobile: boolean): void {
  btn.textContent = isMobile ? "🖥️ Desktop" : "📱 Mobile";
  btn.classList.toggle("is-active", isMobile);
}
