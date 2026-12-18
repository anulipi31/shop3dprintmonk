import { ImageResponse } from "next/og";

/**
 * Share image for shop pages that have no photo of their own (and the default for every shop page).
 * Lives under /shop so it is served on the shop host too (SHOP_HOST rewrites everything into /shop).
 */
export const alt = "3D PRINTMONK Shop — 3D printed products, printed in New Delhi";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function ShopOpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 72,
          background: "#120d0a",
          backgroundImage: "linear-gradient(rgba(255,255,255,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.05) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
          color: "white",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", fontSize: 34, fontWeight: 800, letterSpacing: 4 }}>
          3D PRINT<span style={{ color: "#ff6a13" }}>MONK</span>
          <span style={{ marginLeft: 16, color: "#bcafa5", fontWeight: 600, letterSpacing: 2 }}>SHOP</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 76, fontWeight: 800, lineHeight: 1.05, maxWidth: 950 }}>3D printed products, made to order.</div>
          <div style={{ marginTop: 28, fontSize: 30, color: "#bcafa5" }}>Printed in New Delhi · Delivered across India</div>
        </div>
        <div style={{ display: "flex", height: 6, width: 160, background: "#ff6a13", borderRadius: 3 }} />
      </div>
    ),
    size,
  );
}
