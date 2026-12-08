/**
 * Mobile-first CSS hardening injected into game entry HTML <head>
 * to prevent accidental pull-to-refresh, pinch/double-tap zoom, text selection,
 * and iOS long-press callouts.
 */
export const MOBILE_HARDENING_CSS = `html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;overscroll-behavior:none;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;}`;
