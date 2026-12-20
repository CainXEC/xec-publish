"use client";
// =============================================================================
//  WalletLogin.tsx  —  unified wallet login (readers + authors)
//  Neon style, sibling to MintHandle / ClaimHandle. No email, no password —
//  prove you hold your wallet by sending a fixed 6 XEC dust tx carrying a
//  one-time nonce (OP_RETURN). The sender address becomes your identity.
//
//  Talks to: POST /api/auth/start, GET /api/auth/status
// =============================================================================

import { useState, useEffect, useCallback, useRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import { prewarmPaymentWatch } from "@/lib/ecash/watchPaymentAddress";
import { pollUntil } from "@/lib/ecash/pollUntil";
import {
  payWithCashtab,
  completeCashtabPayment,
  abortCashtabPayment,
  type CashtabGesture,
} from "@/lib/ecash/cashtabPay";
import { takeLoginLaunch, takeLoginReturnWindow, handBackPaymentWindow } from "@/lib/ecash/loginLaunch";
import { isInAppBrowser } from "@/lib/onboardingBreakout";
import InAppBrowserNotice, { useInAppBrowser } from "@/components/onboarding/InAppBrowserNotice";

type Started = {
  ok: true;
  proofAddress: string;
  amountXec: string;
  opReturnRaw: string;
  bip21Url: string;
  expiresAt: string;
};

export default function WalletLogin({ redirectTo = "/" }: { redirectTo?: string }) {
  const [phase, setPhase] = useState<"starting" | "proving" | "done" | "retry">("starting");
  const [started, setStarted] = useState<Started | null>(null);
  const [notice, setNotice] = useState("");
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  // Inside another app's built-in browser (the X app, …): Cashtab can't be
  // auto-opened there (it'd be a blank window), so we say how to continue in
  // Safari/Chrome and leave opening Cashtab to an explicit tap.
  const inApp = useInAppBrowser();
  const [showQr, setShowQr] = useState(false);
  const startedOnceRef = useRef(false);
  const cashtabOpenedRef = useRef(false);
  // A window pre-opened by the "Login" tap (see loginLaunch). On iOS Safari this
  // is the ONLY way to end up with a real new window for Cashtab — the OS won't
  // let the page-load effect open one. Captured on mount; null when /login was
  // reached without a tap (redirect / hard load) — then we fall back below.
  const launchRef = useRef<CashtabGesture | null>(null);
  // The leftover onboarding "Get Cashtab" tab (iOS): we redirect it to POW once
  // login lands, so the self-closing payment tab drops back onto POW, not
  // Cashtab. Null for a normal login (no second tab). See loginLaunch.
  const returnWinRef = useRef<Window | null>(null);
  // The Cashtab PAYMENT tab itself. Cashtab closes it after the send where the
  // browser allows; on iOS Chrome it doesn't, leaving the user on it — so once
  // login lands we navigate THIS window to POW if it's still open after a grace
  // window (see the poll + handBackPaymentWindow). Keeping the handle is the
  // only lever we have: iOS won't let us close or focus a tab.
  const payWinRef = useRef<Window | null>(null);

  // Cashtab web deep link — RAW bip21 (no encodeURIComponent), carries the nonce.
  const cashtabUrl = started ? `https://cashtab.com/#/send?bip21=${started.bip21Url}` : "#";

  const openCashtab = useCallback(() => {
    if (!started || typeof window === "undefined") return;
    cashtabOpenedRef.current = true;
    // If the Login tap pre-opened a window, point THAT at Cashtab — a real
    // window.open()'d tab, so Cashtab can self-close and return after the send
    // (works on iOS Safari, where a fresh window.open here would be blocked).
    const launch = launchRef.current;
    if (launch) {
      launchRef.current = null;
      if (launch.placeholderWindow) payWinRef.current = launch.placeholderWindow;
      void completeCashtabPayment(launch, { bip21: started.bip21Url, cashtabUrl });
      return;
    }
    // No pre-opened window (desktop/Android auto-open, or a manual button tap):
    // extension → in-page popup, else a new Cashtab tab. Exactly one, never both.
    void payWithCashtab({ bip21: started.bip21Url, cashtabUrl });
  }, [started, cashtabUrl]);

  // "Cashtab didn't open?" — the auto-open can be blocked (pop-up blockers, or
  // /login reached without a tap), so this tap is the fallback. A real gesture,
  // so the new tab is allowed even where the auto-open wasn't.
  const reopenCashtab = useCallback(() => {
    if (!started) return;
    void payWithCashtab({ bip21: started.bip21Url, cashtabUrl });
  }, [started, cashtabUrl]);

  // Bail out of login (changed their mind). Abort any Cashtab window the "Login"
  // tap pre-opened so we don't leave a stray tab, then go home. Navigating away
  // unmounts this component, tearing down the payment poller + countdown.
  const cancelLogin = useCallback(() => {
    if (launchRef.current) { abortCashtabPayment(launchRef.current); launchRef.current = null; }
    if (typeof window !== "undefined") window.location.assign("/");
  }, []);

  const startLogin = useCallback(async () => {
    setNotice("");
    setPhase("starting");
    cashtabOpenedRef.current = false;
    setShowQr(false);
    prewarmPaymentWatch(); // warm the shared socket during auth start + Cashtab approval
    try {
      const r = await fetch("/api/auth/start", { method: "POST" });
      const j = await r.json();
      if (!j.ok) {
        // Login couldn't start — don't strand the pre-opened Cashtab tab.
        if (launchRef.current) { abortCashtabPayment(launchRef.current); launchRef.current = null; }
        setNotice(j.error ?? "Couldn’t start login. Try again."); setPhase("retry"); return;
      }
      setStarted(j);
      setPhase("proving");
    } catch {
      if (launchRef.current) { abortCashtabPayment(launchRef.current); launchRef.current = null; }
      setNotice("Network hiccup — try again."); setPhase("retry");
    }
  }, []);

  // Kick the login off the moment the page loads — no intermediate screen. We
  // request the nonce, then (below) hand the payment straight to Cashtab.
  useEffect(() => {
    if (startedOnceRef.current) return;
    startedOnceRef.current = true;
    // Grab the window the "Login" tap pre-opened (if any) BEFORE the async start,
    // so openCashtab can redirect it the moment the nonce lands.
    launchRef.current = takeLoginLaunch();
    returnWinRef.current = takeLoginReturnWindow();
    void startLogin();
  }, [startLogin]);

  // As soon as the nonce is ready, pop Cashtab open with the login payment
  // pre-filled. If the browser blocks the auto-open, the waiting screen's
  // "Cashtab didn't open?" line (reopen / QR) is the manual fallback.
  useEffect(() => {
    if (phase === "proving" && started && !cashtabOpenedRef.current && !isInAppBrowser()) {
      openCashtab();
    }
  }, [phase, started, openCashtab]);

  // poll for the login payment (shared pollUntil: interval + ws nudge on the
  // proof address + 429 backoff; bounded by the nonce-expiry countdown below,
  // which flips `phase` and tears this down).
  useEffect(() => {
    if (phase !== "proving" || !started) return;
    return pollUntil(
      async () => {
        const r = await fetch("/api/auth/status", { cache: "no-store" });
        if (r.status === 429) return { backoff: true };
        const j = await r.json();
        if (j.ok && j.accountId) {
          setPhase("done");
          const powUrl = new URL(redirectTo, window.location.origin).href;
          // Onboarding (iOS): the leftover "Get Cashtab" tab is what a
          // self-closing payment tab drops back onto, and iOS won't let us close
          // or focus it — but we CAN navigate a window we opened. Point it at a
          // signed-in POW now, before the payment tab closes onto it.
          const rw = returnWinRef.current;
          returnWinRef.current = null;
          if (rw && !rw.closed) {
            try {
              rw.location.href = powUrl;
            } catch {
              /* cross-origin navigation blocked */
            }
          }
          // The payment tab: let Cashtab close it itself (the user lands back
          // here, on POW); only if it's still open after the grace window (iOS
          // Chrome ignores the close) do we turn it into POW. Then hard-navigate
          // so every component re-reads auth via /api/me — after, not before, or
          // leaving this page would cancel the grace timer.
          const pw = payWinRef.current;
          payWinRef.current = null;
          void handBackPaymentWindow(pw, powUrl).then(() => {
            setTimeout(() => window.location.assign(redirectTo), 600);
          });
          return { done: true };
        }
        if (j.status === "pocket_address") {
          // Paid from the Pocket (spending balance) — that key can't authenticate.
          // The nonce stays alive server-side, so paying again from the main
          // wallet completes this SAME challenge; keep polling.
          setNotice(j.error ?? "That payment came from your Pocket. Pay from your main Cashtab wallet instead.");
        } else if (j.status === "error") {
          setNotice(j.error ?? "Something went wrong verifying your login.");
        }
        return undefined;
      },
      { onWsAddress: started.proofAddress },
    );
  }, [phase, started, redirectTo]);

  // countdown to nonce expiry
  useEffect(() => {
    if (phase !== "proving" || !started) { setSecondsLeft(null); return; }
    const tick = () => setSecondsLeft(Math.max(0, Math.round((new Date(started.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [phase, started]);

  // if the window expires without payment, let them restart
  useEffect(() => {
    if (phase === "proving" && secondsLeft === 0) {
      setNotice("This login request expired. Start again.");
      setPhase("retry");
      setStarted(null);
    }
  }, [secondsLeft, phase]);

  const mm = secondsLeft != null ? String(Math.floor(secondsLeft / 60)).padStart(1, "0") : "";
  const ss = secondsLeft != null ? String(secondsLeft % 60).padStart(2, "0") : "";

  return (
    <div className="pow-mint">
      <style>{CSS}</style>

      <p className="eyebrow">proofofwriting // login</p>
      <h1 className="title">Log in</h1>
      <p className="sub">No email, no password. Prove your wallet is yours — send a tiny login payment from Cashtab, and you’re in.</p>

      {inApp && phase !== "done" && (
        <InAppBrowserNotice info={inApp} url={() => window.location.href} />
      )}

      {phase === "starting" && (
        <p className="poll">{inApp ? "Getting your login ready…" : "Opening Cashtab…"}</p>
      )}

      {phase === "retry" && (
        <>
          <button className="cta" onClick={() => void startLogin()}>Try again</button>
          {notice && <p className="notice">{notice}</p>}
        </>
      )}

      {phase === "proving" && started && (
        <div className="pay">
          <p className="poll">Waiting for your {started.amountXec} XEC login payment{secondsLeft != null && secondsLeft > 0 && <span className="timer"> · expires in {mm}:{ss}</span>}</p>
          {/* Cashtab opens automatically with the payment pre-filled; this button
              is just an escape hatch if you changed your mind. */}
          <button type="button" className="cta ghost" onClick={cancelLogin}>Cancel</button>
          {/* The fallback, kept to one quiet line so the happy path stays clean.
              No copy-address: a hand-typed send can't carry the login tag. */}
          <p className="fallback">
            {inApp ? "Want to try in here anyway?" : "Cashtab didn’t open?"}{" "}
            <button type="button" className="linkbtn" onClick={reopenCashtab}>{inApp ? "Open Cashtab" : "Open it"}</button>
            {" · "}
            <button type="button" className="linkbtn" aria-expanded={showQr} onClick={() => setShowQr((v) => !v)}>
              {showQr ? "Hide QR code" : "Scan a QR code"}
            </button>
          </p>
          {showQr && (
            <>
              <div className="qr"><QRCodeSVG value={started.bip21Url} size={188} bgColor="#dffff2" fgColor="#05130d" /></div>
              <p className="qrhint">Scan it with Cashtab on another device.</p>
            </>
          )}
          {notice && <p className="notice">{notice}</p>}
        </div>
      )}

      {phase === "done" && (
        <div className="done">
          <h2 className="wonhead">You’re in</h2>
          <p className="wonsub">Taking you there…</p>
        </div>
      )}
    </div>
  );
}

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;700;800&display=swap');

.pow-mint{
  --bg:#070b0a; --panel:#0d1513; --line:#173a33; --text:#d6fff0; --dim:#5f8a7e;
  --neon:#00ff9c; --cyan:#3df0ff; --no:#ff5c6c;
  width:100vw; margin-left:calc(50% - 50vw); min-height:100vh; box-sizing:border-box;
  background-color:var(--bg);
  background-image:
    radial-gradient(1200px 480px at 50% -8%, rgba(0,255,156,.12), transparent 62%);
  color:var(--text);
  font-family:'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  display:flex; flex-direction:column; align-items:center; text-align:center;
  padding:64px 20px 110px;
}
.pow-mint > *{max-width:560px;width:100%;}
.pow-mint .eyebrow{font-size:12px;letter-spacing:.34em;text-transform:uppercase;color:var(--cyan);margin:0 0 16px;
  text-shadow:0 0 10px rgba(61,240,255,.35);}
.pow-mint .title{font-size:42px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:var(--neon);margin:0 0 12px;
  text-shadow:0 0 8px rgba(0,255,156,.55),0 0 26px rgba(0,255,156,.28);}
.pow-mint .sub{color:#a6d8c9;font-size:14.5px;line-height:1.55;margin:0 0 30px;}

.pow-mint .cta{display:inline-block;width:100%;box-sizing:border-box;background:transparent;color:var(--neon);
  border:1px solid var(--neon);border-radius:10px;padding:15px;font:inherit;font-size:15px;font-weight:700;
  letter-spacing:.06em;text-transform:uppercase;cursor:pointer;text-decoration:none;
  box-shadow:0 0 18px rgba(0,255,156,.16),inset 0 0 14px rgba(0,255,156,.05);
  transition:background .15s,color .15s,box-shadow .15s,transform .05s;}
.pow-mint .cta:hover{background:var(--neon);color:#04120c;box-shadow:0 0 30px rgba(0,255,156,.5);}
.pow-mint .cta:active{transform:translateY(1px);}
.pow-mint .cta:disabled{background:transparent;border-color:var(--line);color:var(--dim);box-shadow:none;cursor:not-allowed;}
/* Cancel: a quiet secondary — dim outline, no glow, brightens on hover. It's an
   escape hatch, not the action we want you to take (Cashtab already opened). */
.pow-mint .cta.ghost{border-color:var(--line);color:var(--dim);box-shadow:none;}
.pow-mint .cta.ghost:hover{background:transparent;border-color:var(--neon);color:var(--neon);box-shadow:none;}
.pow-mint .notice{color:var(--no);font-size:14px;margin:14px 0 0;}
/* "Cashtab didn't open?" — a dim footnote with two text-link buttons. */
.pow-mint .fallback{font-size:12.5px;color:var(--dim);margin:16px 0 0;}
.pow-mint .linkbtn{background:none;border:0;padding:0;font:inherit;color:var(--cyan);cursor:pointer;
  text-decoration:underline;text-underline-offset:3px;}
.pow-mint .linkbtn:hover{color:var(--neon);}
.pow-mint .qr{display:inline-block;padding:12px;background:#dffff2;border-radius:12px;margin:16px 0 0;
  box-shadow:0 0 0 1px var(--neon),0 0 24px rgba(0,255,156,.28);}
.pow-mint .qr svg{display:block;}
.pow-mint .qrhint{font-size:12px;color:var(--dim);margin:10px 0 0;}

.pow-mint .poll{font-size:14px;color:var(--text);margin:10px 0 0;}
.pow-mint .pay .poll{margin:0 0 16px;}
.pow-mint .poll::after{content:"\\2588";margin-left:3px;color:var(--neon);animation:pow-blink 1s steps(1) infinite;}
.pow-mint .timer{color:var(--cyan);}
@keyframes pow-blink{50%{opacity:0;}}

.pow-mint .done{display:flex;flex-direction:column;align-items:center;}
.pow-mint .wonhead{font-size:26px;color:var(--neon);text-transform:uppercase;letter-spacing:.04em;margin:24px 0 6px;
  text-shadow:0 0 10px rgba(0,255,156,.5);}
.pow-mint .wonsub{color:var(--dim);margin:0 0 22px;}

@media (prefers-reduced-motion:reduce){.pow-mint *{transition:none!important;animation:none!important;}}
@media (max-width:480px){.pow-mint .title{font-size:32px;}}

/* PAPER (light mode) — warm manuscript grounds, ink type, glow killed.
   Mirrors the feed/article paper token set (see feedTheme.js). */
html:not(.dark) .pow-mint{
  --bg:#f6f4ed; --panel:#fdfcf8; --line:#e3dfd2; --text:#1a1c17; --dim:#5e6155;
  --neon:#12703c; --cyan:#0e6b74; --no:#a3312f; --live:#00c853;
  --paper-shadow:0 1px 2px rgba(26,28,23,.05);
  background-image:none;
}
html:not(.dark) .pow-mint *{text-shadow:none;}
html:not(.dark) .pow-mint .sub{color:#4a4d42;}
/* CTA: filled ink-green with paper text on hover, one soft shadow, no glow. */
html:not(.dark) .pow-mint .cta{box-shadow:var(--paper-shadow);}
html:not(.dark) .pow-mint .cta:hover{background:var(--neon);color:#fdfcf8;box-shadow:var(--paper-shadow);}
/* Cancel stays a quiet ghost in light mode too (don't fill it on hover). */
html:not(.dark) .pow-mint .cta.ghost:hover{background:transparent;color:var(--neon);}
/* QR: a clean near-white plate with a hairline, not a mint tile with a halo. */
html:not(.dark) .pow-mint .qr{background:#fff;box-shadow:0 0 0 1px var(--line),var(--paper-shadow);}
`;
