import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { sign, buildV3Add } from "@/lib/temu";
import { parseProductHtml } from "@/lib/import-product";
import { isPublicAddress } from "@/lib/safe-fetch";
import { decrypt, encrypt, hashPassword, verifyPassword } from "@/lib/crypto";

describe("temu sign", () => {
  it("sorts keys, joins key+value, wraps with secret, md5 uppercase; objects as JSON", () => {
    const params = { type: "a.b", app_key: "k", list: [{ x: 1 }], timestamp: 5 };
    const expected = crypto.createHash("md5").update('S' + 'app_keyk' + 'list[{"x":1}]' + 'timestamp5' + 'typea.b' + 'S').digest("hex").toUpperCase();
    expect(sign(params, "S")).toBe(expected);
  });

  it("builds a v3 add body within Temu limits", () => {
    const body = buildV3Add({
      externalGoodsId: "p1", goodsName: "x".repeat(600), goodsDesc: "d", bulletPoints: ["1", "2", "3", "4", "5", "6"],
      images: [], priceKrw: 12900, stock: 7, shipmentLimitDay: 2,
    }, ["i1", "i2", "i3"]);
    expect(body.goodsBasic.goodsName).toHaveLength(500);
    expect(body.goodsBasic.bulletPoints).toHaveLength(5);
    expect(body.skuList[0].price.basePrice).toEqual({ amount: "12900", currency: "KRW" });
  });
});

describe("parseProductHtml", () => {
  it("reads JSON-LD product first", () => {
    const html = `<script type="application/ld+json">{"@type":"Product","name":"스텐 텀블러","description":"보온 12시간",
      "image":["/a.jpg","https://cdn.x.com/b.jpg"],"offers":{"price":"12,900"}}</script><img src="/logo.png"><img src="/c.jpg">`;
    const d = parseProductHtml(html, "https://shop.example.com/p/1");
    expect(d).toMatchObject({ title: "스텐 텀블러", priceKrw: 12900, text: "보온 12시간" });
    expect(d.images).toEqual(["https://shop.example.com/a.jpg", "https://cdn.x.com/b.jpg", "https://shop.example.com/c.jpg"]);
  });

  it("falls back to og tags and <title>", () => {
    const html = `<title>무선 선풍기 &amp; 거치대</title><meta property="og:image" content="https://i.x/1.jpg">
      <meta name="description" content="3단 풍량">`;
    expect(parseProductHtml(html, "https://x.com")).toMatchObject({ title: "무선 선풍기 & 거치대", priceKrw: null, images: ["https://i.x/1.jpg"], text: "3단 풍량" });
  });
});

describe("isPublicAddress", () => {
  it.each(["127.0.0.1", "10.1.2.3", "192.168.0.1", "169.254.169.254", "::1", "::ffff:127.0.0.1", "fd00::1"])("blocks %s", (ip) =>
    expect(isPublicAddress(ip)).toBe(false));
  it.each(["8.8.8.8", "211.234.10.1", "2606:4700::1111"])("allows %s", (ip) => expect(isPublicAddress(ip)).toBe(true));
});

describe("crypto", () => {
  it("round-trips tokens and passwords", async () => {
    expect(decrypt(encrypt("tok-123"))).toBe("tok-123");
    const h = await hashPassword("pw1234!");
    expect(await verifyPassword("pw1234!", h)).toBe(true);
    expect(await verifyPassword("wrong", h)).toBe(false);
  });
});
