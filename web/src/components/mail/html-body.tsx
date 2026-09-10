"use client";

import { useEffect, useMemo, useRef, useState } from "react";

// Mail HTML is untrusted and often hostile (tracking pixels at best). It is
// rendered in an <iframe sandbox> with an opaque origin, so it can reach
// neither our cookies nor the DOM, and a Content-Security-Policy inside the
// document decides what it may load:
//
//   - no scripts, except our own height reporter, which carries a nonce
//     generated per render that the mail content cannot know;
//   - images only from data: (inline pictures were embedded server-side)
//     until the operator opts in to remote ones, which is what a tracking
//     pixel needs to phone home;
//   - nothing else — no fonts, no fetch, no frames, no forms.
//
// Links open in a new tab through `allow-popups-to-escape-sandbox`, so the
// page they land on is a normal page rather than a sandboxed one.

const FRAME_STYLE = `
  :root { color-scheme: light; }
  body {
    margin: 0; padding: 20px 24px;
    font: 14px/1.55 -apple-system, "Segoe UI", Helvetica, Arial, sans-serif;
    color: #1c1a17; background: #fff; overflow-wrap: anywhere;
  }
  img { max-width: 100%; height: auto; }
  pre { white-space: pre-wrap; }
  blockquote { margin: 0 0 0 8px; padding-left: 12px; border-left: 2px solid #ddd; color: #5c5650; }
`;

function buildDocument(html: string, remoteImages: boolean, nonce: string) {
  const img = remoteImages ? "data: https: http:" : "data:";
  const csp = [
    "default-src 'none'",
    `img-src ${img}`,
    "style-src 'unsafe-inline'",
    `script-src 'nonce-${nonce}'`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  // The reporter posts the document height whenever it changes, tagged with
  // the nonce so the parent can tell this frame's messages from any other.
  const reporter = `
    (function () {
      var last = 0;
      function report() {
        var h = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
        if (h !== last) { last = h; parent.postMessage({ mailFrame: ${JSON.stringify(nonce)}, height: h }, "*"); }
      }
      new ResizeObserver(report).observe(document.documentElement);
      window.addEventListener("load", report);
      report();
    })();`;

  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<base target="_blank">
<style>${FRAME_STYLE}</style>
</head><body>${html}<script nonce="${nonce}">${reporter}</script></body></html>`;
}

const randomNonce = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replace(/-/g, "")
    : Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);

export function HtmlBody({
  html,
  remoteImages,
}: {
  html: string;
  remoteImages: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(240);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh nonce per document is the point
  const nonce = useMemo(randomNonce, [html, remoteImages]);
  const doc = useMemo(
    () => buildDocument(html, remoteImages, nonce),
    [html, remoteImages, nonce],
  );

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { mailFrame?: string; height?: number };
      if (data?.mailFrame !== nonce || typeof data.height !== "number") return;
      setHeight(Math.min(Math.max(Math.ceil(data.height), 80), 20_000));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [nonce]);

  return (
    <iframe
      ref={frame}
      title="Contenu du message"
      sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
      srcDoc={doc}
      style={{ height }}
      className="block w-full border-0 bg-white"
    />
  );
}

/** Whether the body would load anything remote if allowed to. */
export const hasRemoteImages = (html: string) =>
  /<img[^>]+src\s*=\s*["']?\s*https?:/i.test(html) ||
  /url\(\s*["']?https?:/i.test(html);
